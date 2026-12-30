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
    let mut inputs = Vec::new();
    let mut entries = Vec::new();
    for row in ins {
        let outpoint = &row["outpoint"];
        let witness = hex::decode(row["witness"].as_str().unwrap()).unwrap();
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
        &SecretKey::from_slice(&hex::decode("01".repeat(32)).unwrap()).unwrap(),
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

fn main() {
    let mut raw = String::new();
    std::io::stdin().take(6144 * 1024).read_to_string(&mut raw).unwrap();
    let bodies: Value = serde_json::from_str(&raw).unwrap();
    for body in bodies.as_array().unwrap() {
        let tx = &body["tx"];
        let buy = body["action"] == "buy";
        let last = tx["inputs"].as_array().unwrap().len()-1;
        let inputs: Vec<_> = tx["inputs"].as_array().unwrap().iter().enumerate().map(|(i,row)| {
            let coin = &row["utxo"];
            let witness = if i == last {
                format!("41{}01", "00".repeat(64))
            } else if !buy && i == 2 {
                let template = body["referenceCovenantInputs"][0]["signature_script"].as_str().unwrap();
                // Signature-first-args descriptor produces this exact layout.
                assert!(template.starts_with(&format!("41{}", "00".repeat(65))));
                format!("41{}01{}", "00".repeat(64), &template[132..])
            } else {
                row["signatureScript"].as_str().unwrap().to_string()
            };
            json!({
                "outpoint": {"transactionId":row["transactionId"], "index":row["index"]},
                "sequence":row["sequence"], "computeBudget": row["computeBudget"].as_u64().unwrap().to_string(),
                "spk":{"version":0,"script":&coin["scriptPublicKey"].as_str().unwrap()[4..]},
                "covenantId":coin["covenantId"], "amount":coin["amount"],
                "utxoDaaScore":coin["blockDaaScore"], "witness":witness
            })
        }).collect();
        let outputs: Vec<_> = tx["outputs"].as_array().unwrap().iter().map(|row| json!({
            "spk":{"version":0,"script":&row["scriptPublicKey"].as_str().unwrap()[4..]},
            "amount":row["value"], "covenantId":row["covenant"]["covenantId"],
            "authorizingInput":row["covenant"]["authorizingInput"],
        })).collect();
        let fixture = json!({"version":1,"lockTime":tx["lockTime"],"payloadHex":tx["payload"],
            "inputs":inputs,"outputs":outputs});
        let signers = if buy {vec![last]} else {vec![2,last]};
        let (mut signed, coins) = signed_fixture(&fixture,&signers);
        let mass = calc_storage_mass(false,coins.iter().map(Into::into),
            signed.outputs.iter().map(Into::into),
            kaspa_consensus_core::config::params::MAINNET_PARAMS.storage_mass_parameter).unwrap();
        assert_eq!(mass,u64_field(tx,"storageMass"));
        signed.set_storage_mass(mass);
        execute(&signed,&coins,None).unwrap();
        assert_eq!(coins.iter().map(|c|c.amount).sum::<u64>()-signed.outputs.iter().map(|o|o.value).sum::<u64>(),
            body["expectedFee"].as_u64().unwrap());
        println!("DagDex native {} {}: ScriptEngine, outputs, fees and storage mass verified.",body["ticker"].as_str().unwrap_or("DAGT"),body["action"].as_str().unwrap());
        let signed_inputs = signed.inputs.iter().zip(tx["inputs"].as_array().unwrap()).map(|(i, row)| {
            let mut answer = row.clone();
            answer["signatureScript"] = json!(hex::encode(&i.signature_script));
            answer
        }).collect::<Vec<_>>();
        let mut safe = tx.clone();
        safe["inputs"] = json!(signed_inputs);
        println!("DAGDEX_SIGNED_FIXTURE {}",json!({"action":body["action"],"id":signed.id().to_string(),"safe":safe}));
        signed.inputs[last].signature_script[1] ^= 1;
        assert!(execute(&signed,&coins,None).is_err());
    }
}
