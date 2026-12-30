//! Standalone host fixture: offline txscript execution with a public test
//! key. Not linked into Android and does not have a transport or wallet API.
use kaspa_consensus_core::{
    hashing::{
        sighash::{calc_schnorr_signature_hash, SigHashReusedValuesUnsync},
        sighash_type::SIG_HASH_ALL,
    },
    mass::{calc_storage_mass, units::{ComputeBudget, Gram}},
    subnets::SUBNETWORK_ID_NATIVE,
    tx::{
        ComputeCommit, CovenantBinding, PopulatedTransaction, ScriptPublicKey, Transaction,
        TransactionInput, TransactionOutpoint, TransactionOutput, UtxoEntry,
    },
    Hash,
};
use kaspa_txscript::{caches::Cache, covenants::CovenantsContext, EngineCtx, EngineFlags,
    SeqCommitAccessor, TxScriptEngine};
use secp256k1::{Keypair, Message, Secp256k1, SecretKey};
use serde_json::{json, Value};
use std::io::Read;

fn script(row: &Value) -> ScriptPublicKey {
    let spk = &row["spk"];
    assert_eq!(spk["version"], 0);
    ScriptPublicKey::new(
        0,
        hex::decode(spk["script"].as_str().unwrap()).unwrap().into(),
    )
}

fn u64_field(row: &Value, field: &str) -> u64 {
    row[field].as_str().unwrap().parse().unwrap()
}

fn signed_fixture(value: &Value, signers: &[usize]) -> (Transaction, Vec<UtxoEntry>) {
    assert_eq!(value["version"], 1);
    let ins = value["inputs"].as_array().unwrap();
    assert!((1..=23).contains(&ins.len()));
    if signers.contains(&1) {
        assert_eq!(ins[1]["outpoint"]["transactionId"], "71".repeat(32));
        assert_eq!(
            ins[1]["spk"]["script"],
            "2079be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798ac"
        );
    }
    let mut inputs = Vec::new();
    let mut entries = Vec::new();
    for row in ins {
        let outpoint = &row["outpoint"];
        let witness = hex::decode(row["witness"].as_str().unwrap()).unwrap();
        if inputs.len() == 1 && signers.contains(&1) {
            assert_eq!(witness, [vec![65], vec![0; 64], vec![1]].concat());
        }
        inputs.push(TransactionInput::new_with_mass(
            TransactionOutpoint::new(
                outpoint["transactionId"].as_str().unwrap().parse().unwrap(),
                outpoint["index"].as_u64().unwrap().try_into().unwrap(),
            ),
            witness,
            u64_field(row, "sequence"),
            ComputeCommit::ComputeBudget(ComputeBudget(
                u64_field(row, "computeBudget").try_into().unwrap(),
            )),
        ));
        entries.push(UtxoEntry::new(
            u64_field(row, "amount"),
            script(row),
            u64_field(row, "utxoDaaScore"),
            false,
            row["covenantId"].as_str().map(|id| id.parse().unwrap()),
        ));
    }
    let outputs = value["outputs"]
        .as_array()
        .unwrap()
        .iter()
        .map(|row| {
            let covenant = row["covenantId"].as_str().map(|id| {
                CovenantBinding::new(
                    row["authorizingInput"]
                        .as_u64()
                        .unwrap()
                        .try_into()
                        .unwrap(),
                    id.parse().unwrap(),
                )
            });
            TransactionOutput::with_covenant(u64_field(row, "amount"), script(row), covenant)
        })
        .collect();
    let mut tx = Transaction::new(
        1,
        inputs,
        outputs,
        u64_field(value, "lockTime"),
        SUBNETWORK_ID_NATIVE,
        0,
        hex::decode(value["payloadHex"].as_str().unwrap()).unwrap(),
    );
    let pair = Keypair::from_secret_key(
        &Secp256k1::new(),
        &SecretKey::from_slice(&hex::decode(format!("{}01", "00".repeat(31))).unwrap()).unwrap(),
    );
    let placeholder = [vec![65], vec![0; 64], vec![1]].concat();
    for &index in signers {
        let populated = PopulatedTransaction::new(&tx, entries.clone());
        let digest = calc_schnorr_signature_hash(
            &populated,
            index,
            SIG_HASH_ALL,
            &SigHashReusedValuesUnsync::new(),
        );
        let sig = pair.sign_schnorr(Message::from_digest(digest.as_bytes()));
        let witness = &mut tx.inputs[index].signature_script;
        let offsets: Vec<_> = witness
            .windows(66)
            .enumerate()
            .filter_map(|(i, part)| (part == placeholder).then_some(i))
            .collect();
        assert_eq!(offsets.len(), 1);
        let start = offsets[0] + 1;
        witness[start..start + 64].copy_from_slice(sig.as_ref());
    }
    tx.finalize();
    (tx, entries)
}

struct FixtureClock(Hash, Hash);
impl SeqCommitAccessor for FixtureClock {
    fn is_chain_ancestor_from_pov(&self, block_hash: Hash) -> Option<bool> {
        Some(block_hash == self.0)
    }
    fn seq_commitment_within_depth(&self, block_hash: Hash) -> Option<Hash> {
        (block_hash == self.0).then_some(self.1)
    }
}

fn execute(
    tx: &Transaction,
    entries: &[UtxoEntry],
    clock: Option<&FixtureClock>,
) -> Result<(), String> {
    let populated = PopulatedTransaction::new(tx, entries.to_vec());
    let covenants = CovenantsContext::from_tx(&populated).map_err(|e| e.to_string())?;
    let cache = Cache::new(100);
    let reused = SigHashReusedValuesUnsync::new();
    for (index, input) in tx.inputs.iter().enumerate() {
        let mut engine = TxScriptEngine::from_transaction_input_with_script_units_limit(
            &populated,
            input,
            index,
            &entries[index],
            EngineCtx::new(&cache)
                .with_reused(&reused)
                .with_covenants_ctx(&covenants)
                .with_seq_commit_accessor_opt(clock.map(|c| c as &dyn SeqCommitAccessor)),
            EngineFlags {
                covenants_enabled: true,
                sigop_script_units: Gram(
                    kaspa_consensus_core::config::params::MAINNET_PARAMS.mass_per_sig_op,
                )
                .into(),
            },
            input.compute_commit.allowed_script_units(),
        );
        engine
            .execute()
            .map_err(|e| format!("input {index}: {e}"))?;
    }
    Ok(())
}

/// Run the exact Android packet, including its measured fee and descriptor,
/// with the public synthetic scalar. No transaction leaves the harness.
fn check_action(packet: &Value) {
    let rows = packet["slots"].as_array().unwrap();
    let signers: Vec<_> = rows.iter().map(|s| s["index"].as_u64().unwrap() as usize).collect();
    let unsigned = &packet["tx"];
    let inputs: Vec<_> = unsigned["inputs"].as_array().unwrap().iter().enumerate().map(|(i, row)| {
        let coin = &row["utxo"];
        let witness = rows.iter().find(|r| r["index"] == i).map_or_else(
            || &row["signatureScript"], |r| &r["template"]);
        json!({
            "outpoint": {"transactionId":row["transactionId"], "index":row["index"]},
            "sequence":row["sequence"], "computeBudget": row["computeBudget"].as_u64().unwrap().to_string(),
            "spk":{"version":0,"script":&coin["scriptPublicKey"].as_str().unwrap()[4..]},
            "covenantId":coin["covenantId"], "amount":coin["amount"],
            "utxoDaaScore":coin["blockDaaScore"], "witness":witness
        })
    }).collect();
    let outputs: Vec<_> = unsigned["outputs"].as_array().unwrap().iter().map(|row| json!({
        "spk":{"version":0,"script":&row["scriptPublicKey"].as_str().unwrap()[4..]},
        "amount":row["value"], "covenantId":row["covenant"]["covenantId"],
        "authorizingInput":row["covenant"]["authorizingInput"],
    })).collect();
    let mut fixture = json!({"version":1,"lockTime":unsigned["lockTime"],"payloadHex":unsigned["payload"],
        "inputs":inputs,"outputs":outputs});
    let (mut tx, coins) = signed_fixture(&fixture, &signers);
    let clock = packet["expiry"].is_object().then(|| FixtureClock(
        packet["expiry"]["anchorHash"].as_str().unwrap().parse().unwrap(),
        packet["expiry"]["commitment"].as_str().unwrap().parse().unwrap(),
    ));
    execute(&tx, &coins, clock.as_ref()).unwrap();
    assert_eq!(tx.id().to_string(), unsigned["id"]);
    assert_eq!(coins.iter().map(|x|x.amount).sum::<u64>()-tx.outputs.iter().map(|o|o.value).sum::<u64>(),
        u64_field(packet,"feeSompi"));
    let storage = calc_storage_mass(false, coins.iter().map(Into::into),
        tx.outputs.iter().map(Into::into),
        kaspa_consensus_core::config::params::MAINNET_PARAMS.storage_mass_parameter).unwrap();
    assert_eq!(storage.to_string(), unsigned["storageMass"]);
    let populated = PopulatedTransaction::new(&tx, coins.clone());
    for (index, slot) in signers.iter().copied().zip(rows) {
        let hash = calc_schnorr_signature_hash(&populated, index, SIG_HASH_ALL, &SigHashReusedValuesUnsync::new());
        assert_eq!(hash.to_string(), slot["expectedSighash"]);
        if let Some(script) = packet["scripts"].as_array().unwrap().iter().find(|s|s["inputIndex"] == index) {
            let at = script["signatureOffsets"][0].as_u64().unwrap() as usize;
            let mut witness = hex::decode(script["prebuiltSignatureScript"].as_str().unwrap()).unwrap();
            assert_eq!(&witness[at..at + 65], &[0;65]);
            witness[at..at + 65].copy_from_slice(&tx.inputs[index].signature_script[at..at + 65]);
            assert_eq!(witness, tx.inputs[index].signature_script);
        }
    }
    // Neither a changed wallet signature nor a redirected permissionless
    // settlement may execute.
    if let Some(slot) = rows.first() {
        let i = slot["index"].as_u64().unwrap() as usize;
        let at = slot["at"].as_u64().unwrap() as usize;
        tx.inputs[i].signature_script[at] ^= 1;
        assert!(execute(&tx, &coins, clock.as_ref()).is_err());
    } else {
        fixture["outputs"][0]["spk"]["script"] = json!(format!("aa20{}87", "ff".repeat(32)));
        let (bad, coins) = signed_fixture(&fixture, &signers);
        assert!(execute(&bad, &coins, clock.as_ref()).is_err());
    }
    println!("Native action {}: exact body, fee, digests and witnesses passed; tampering refused.", packet["action"].as_str().unwrap());
}

fn main() {
    let mut fixture = String::new();
    std::io::stdin()
        .take(524_288)
        .read_to_string(&mut fixture)
        .unwrap();
    let body: Value = serde_json::from_str(&fixture).unwrap();
    if body.get("action").is_some() {
        check_action(&body);
        return;
    }
    let (route, destination, signers): (&str, usize, &[usize]) =
        match body["kind"].as_str().unwrap() {
            "transaction" => ("mint", 1, &[1]),
        "nft-transfer" => ("NFT transfer", 0, &[0, 1]),
            "fixed-buy" => ("fixed buy", 0, &[1]),
            "dutch-buy" => ("Dutch buy", 0, &[1]),
            "fixed-list" => ("fixed list", 0, &[0, 1]),
            "dutch-list" => ("Dutch list", 0, &[0, 1]),
            "english-list" => ("English auction list", 0, &[0, 1]),
            "english-bid" => ("first English auction bid", 0, &[1]),
        "english-outbid" => ("English auction outbid", 0, &[1]),
            "english-settle" => ("English auction settlement", 0, &[]),
            "offer-make" => ("direct offer creation", 0, &[0]),
            "offer-cancel" => ("direct offer cancellation", 0, &[0]),
            "offer-return" => ("mature direct offer return", 0, &[0]),
            "offer-accept" => ("held-NFT offer acceptance", 0, &[0]),
            "offer-accept-fixed" => ("fixed listing offer acceptance", 0, &[0]),
            "offer-accept-dutch" => ("Dutch listing offer acceptance", 0, &[0]),
            "offer-accept-english" => ("unbid English listing offer acceptance", 0, &[0]),
            _ => panic!("Not one of the recorded fixture routes"),
        };
    let clock = body.get("clock").map(|c| {
        FixtureClock(
            c["anchor"].as_str().unwrap().parse().unwrap(),
            c["commitment"].as_str().unwrap().parse().unwrap(),
        )
    });
    let (tx, entries) = signed_fixture(&body, signers);
    execute(&tx, &entries, clock.as_ref()).unwrap();
    if let Some(packet) = body.get("prepared") {
        assert_eq!(packet["tx"]["id"], tx.id().to_string());
        let storage = calc_storage_mass(false, entries.iter().map(Into::into),
            tx.outputs.iter().map(Into::into),
            kaspa_consensus_core::config::params::MAINNET_PARAMS.storage_mass_parameter).unwrap();
        assert_eq!(packet["tx"]["storageMass"], storage.to_string());
        let template = packet["itemWitness"].as_str().unwrap();
        let witness = hex::encode(&tx.inputs[0].signature_script);
        let at = packet["signatureOffset"].as_u64().unwrap() as usize * 2;
        assert_eq!(witness.len(), template.len());
        assert_eq!(&witness[..at], &template[..at]);
        assert_eq!(&witness[at+128..], &template[at+128..]);
        let descriptor = &packet["script"];
        let populated = PopulatedTransaction::new(&tx, entries.clone());
        let hash = calc_schnorr_signature_hash(&populated, 0, SIG_HASH_ALL, &SigHashReusedValuesUnsync::new());
        assert_eq!(descriptor["expectedSighash"], hash.to_string());
        assert_eq!(descriptor["signatureOffsets"][0], packet["signatureOffset"]);
        let mut assembled = hex::decode(descriptor["prebuiltSignatureScript"].as_str().unwrap()).unwrap();
        assert_eq!(&assembled[at/2..at/2+65], &[0; 65]);
        assembled[at/2..at/2+65].copy_from_slice(&tx.inputs[0].signature_script[at/2..at/2+65]);
        assert_eq!(assembled, tx.inputs[0].signature_script);
    }
    if let Some(clock) = clock.as_ref() {
        let invalid = FixtureClock(clock.0, Hash::from_bytes([0xff; 32]));
        assert!(execute(&tx, &entries, Some(&invalid)).is_err());
    }
    let make = body["kind"] == "offer-make";
    let mut misdirected = body;
    misdirected["outputs"][destination]["spk"]["script"] =
        Value::String(format!("aa20{}87", "ff".repeat(32)));
    let (tx, entries) = signed_fixture(&misdirected, signers);
    let refused = execute(&tx, &entries, clock.as_ref());
    assert!(if make {
        refused.is_err()
    } else {
        matches!(refused, Err(error) if error.starts_with("input 0:"))
    });
    println!("Native txscript accepted {route} across {} inputs and refused a re-signed wrong NFT destination.", entries.len());
}
