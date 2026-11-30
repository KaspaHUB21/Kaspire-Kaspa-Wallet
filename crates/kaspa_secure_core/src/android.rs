use crate::{
    address_with_prefix, derive_address_range, derive_backup_key_bytes, derive_backup_key_v3_bytes,
    derive_evm_address, export_evm_private_key, export_private_key, finalize_tangem_commit,
    finalize_tangem_reveal, generate_wallet_with_passphrase, import_private_key,
    import_wallet_with_passphrase, prepare_evm_transaction, prepare_inscription,
    prepare_kcc20_transfer, prepare_kron_transfer, prepare_policy_transaction, prepare_pskt,
    prepare_reveal, prepare_tangem_commit, prepare_tangem_reveal, prepare_transaction,
    prepare_wyrm_genesis, prepare_wyrm_transition, public_key, sign_evm_transaction,
    sign_kcc20_transfer, sign_personal_message, sign_policy_transaction, sign_pskt, sign_reveal,
    sign_transaction, sign_wyrm_genesis, sign_wyrm_transition, tangem_address,
    EvmTransactionRequest, InscriptionRequest, Kcc20TransferRequest, KronTransferRequest,
    PolicyTransactionRequest, RevealRequest, SendRequest, TangemCommitRequest,
    TangemRevealRequest, WyrmGenesisRequest, WyrmTransitionRequest,
};

#[unsafe(no_mangle)]
pub extern "system" fn Java_space_kasvault_wallet_SecureCore_deriveHiddenKas(mut env: JNIEnv, _class: JClass, secret: JByteArray, branch: jni::sys::jint, start: jni::sys::jint, count: jni::sys::jint) -> jstring {
    let result=(||{let secret=read_secret(&mut env,&secret)?;
        if branch<0 || start<0 || count<0 {return Err("Invalid hidden-account range".into());}
        crate::hidden_kas::derive(&secret,branch as u32,start as u32,count as u32)
            .and_then(|v|serde_json::to_string(&v).map_err(|_|crate::CoreError::Serialization)).map_err(|e|e.to_string())})();
    output(&mut env,result.unwrap_or_else(error_json))
}
#[unsafe(no_mangle)]
pub extern "system" fn Java_space_kasvault_wallet_SecureCore_prepareHiddenKas(mut env: JNIEnv, _class: JClass, secret: JByteArray, request: JString) -> jstring {
    let result=(||{let secret=read_secret(&mut env,&secret)?;let r=read(&mut env,&request)?;
        if r.len()>1024*1024 {return Err("Hidden KAS request too large".into());}
        let r=serde_json::from_str(&r).map_err(|e|format!("Invalid hidden KAS request: {e}"))?;
        crate::hidden_kas::prepare(&secret,&r).map(|v|v.to_string()).map_err(|e|e.to_string())})();
    output(&mut env,result.unwrap_or_else(error_json))
}
#[unsafe(no_mangle)]
pub extern "system" fn Java_space_kasvault_wallet_SecureCore_signHiddenKas(mut env: JNIEnv, _class: JClass, secret: JByteArray, request: JString, hash: JString) -> jstring {
    let result=(||{let secret=read_secret(&mut env,&secret)?;let raw=read(&mut env,&request)?;let hash=read(&mut env,&hash)?;
        if raw.len()>1024*1024 {return Err("Hidden KAS request too large".into());}
        let r=serde_json::from_str(&raw).map_err(|e|format!("Invalid hidden KAS request: {e}"))?;
        crate::hidden_kas::sign(&secret,&r,&hash).map(|v|v.to_string()).map_err(|e|e.to_string())})();
    output(&mut env,result.unwrap_or_else(error_json))
}
#[unsafe(no_mangle)]
pub extern "system" fn Java_space_kasvault_wallet_SecureCore_verifySavedHiddenKas(mut env: JNIEnv, _class: JClass, secret: JByteArray, saved: JString) -> jstring {
    let result=(||{let secret=read_secret(&mut env,&secret)?;let raw=read(&mut env,&saved)?;
        if raw.len()>1024*1024 {return Err("Saved payment too large".into());}
        let saved=serde_json::from_str(&raw).map_err(|e|format!("Invalid saved payment: {e}"))?;
        crate::hidden_kas::verify_saved(&secret,&saved).map(|_|"{\"valid\":true}".into()).map_err(|e|e.to_string())})();
    output(&mut env,result.unwrap_or_else(error_json))
}

#[unsafe(no_mangle)]
pub extern "system" fn Java_space_kasvault_wallet_SecureCore_describeCovenantVault(mut env: JNIEnv, _class: JClass, terms: JString) -> jstring {
    let result=read(&mut env,&terms).and_then(|raw| {
        if raw.len()>16384 {return Err("Vault terms too large".into());}
        let terms=serde_json::from_str(&raw).map_err(|e|format!("Invalid vault terms: {e}"))?;
        crate::covenant_vault::descriptor(&terms).map(|v|v.to_string()).map_err(|e|e.to_string())
    });output(&mut env,result.unwrap_or_else(error_json))
}
#[unsafe(no_mangle)]
pub extern "system" fn Java_space_kasvault_wallet_SecureCore_prepareCovenantVault(mut env: JNIEnv, _class: JClass, request: JString) -> jstring {
    let result=read(&mut env,&request).and_then(|r| {
        if r.len()>1024*1024 {return Err("Vault request too large".into());}
        let request=serde_json::from_str(&r).map_err(|e|format!("Invalid vault request: {e}"))?;
        crate::covenant_vault::prepare(&request).map(|v|v.to_string()).map_err(|e|e.to_string())
    });output(&mut env,result.unwrap_or_else(error_json))
}
#[unsafe(no_mangle)]
pub extern "system" fn Java_space_kasvault_wallet_SecureCore_signCovenantVault(mut env: JNIEnv, _class: JClass, secret: JByteArray, request: JString, hash: JString) -> jstring {
    let result=(||{let secret=read_secret(&mut env,&secret)?;let raw=read(&mut env,&request)?;let hash=read(&mut env,&hash)?;
        if raw.len()>1024*1024 {return Err("Vault request too large".into());}
        let request=serde_json::from_str(&raw).map_err(|e|format!("Invalid vault request: {e}"))?;
        crate::covenant_vault::sign(&secret,&request,&hash).map(|v|v.to_string()).map_err(|e|e.to_string())})();
    output(&mut env,result.unwrap_or_else(error_json))
}
#[unsafe(no_mangle)]
pub extern "system" fn Java_space_kasvault_wallet_SecureCore_signProtectedVault(mut env: JNIEnv, _class: JClass, secret: JByteArray, request: JString, hash: JString, opening: JByteArray) -> jstring {
    let result=(||{
        let secret=read_secret(&mut env,&secret)?;
        let key=zeroize::Zeroizing::new(env.convert_byte_array(&opening).map_err(|_|"Invalid opening key".to_string())?);
        let zeros=vec![0i8;key.len()];env.set_byte_array_region(&opening,0,&zeros).map_err(|_|"Cannot clear opening key".to_string())?;
        let raw=read(&mut env,&request)?;let hash=read(&mut env,&hash)?;
        if raw.len()>1024*1024 {return Err("Vault request too large".into());}
        let request=serde_json::from_str(&raw).map_err(|_|"Invalid vault request".to_string())?;
        crate::covenant_vault::sign_with_opening(&secret,&request,&hash,&key).map(|v|v.to_string()).map_err(|e|e.to_string())
    })();output(&mut env,result.unwrap_or_else(error_json))
}
#[unsafe(no_mangle)]
pub extern "system" fn Java_space_kasvault_wallet_SecureCore_validateVaultRecord(mut env: JNIEnv, _class: JClass, record: JString) -> jstring {
    let result=read(&mut env,&record).and_then(|raw|crate::vault_recovery::validate_record(&raw).map(|v|v.to_string()).map_err(|e|e.to_string()));
    output(&mut env,result.unwrap_or_else(error_json))
}
#[unsafe(no_mangle)]
pub extern "system" fn Java_space_kasvault_wallet_SecureCore_vaultRecovery(mut env: JNIEnv, _class: JClass, password: JByteArray, data: JString, seal: jni::sys::jboolean) -> jstring {
    let result=(|| {
        let mut bytes=zeroize::Zeroizing::new(env.convert_byte_array(&password).map_err(|_|"Invalid password buffer".to_string())?);
        let zeros=vec![0i8;bytes.len()];env.set_byte_array_region(&password,0,&zeros).map_err(|_|"Cannot clear JNI password".to_string())?;
        let data=read(&mut env,&data)?;
        let result=if seal!=0 {crate::vault_recovery::seal(&bytes,&data)}else{crate::vault_recovery::open(&bytes,&data)};
        bytes.zeroize();result.map(|v|serde_json::json!({"data":v}).to_string()).map_err(|e|e.to_string())})();
    output(&mut env,result.unwrap_or_else(error_json))
}

#[unsafe(no_mangle)]
pub extern "system" fn Java_space_kasvault_wallet_SecureCore_addressWithPrefix(
    mut env: JNIEnv,
    _class: JClass,
    address: JString,
    testnet: jni::sys::jboolean,
) -> jstring {
    let result = read(&mut env, &address).and_then(|address| {
        address_with_prefix(&address, testnet != 0).map_err(|error| error.to_string())
    });
    output(&mut env, result.unwrap_or_else(error_json))
}

#[unsafe(no_mangle)]
pub extern "system" fn Java_space_kasvault_wallet_SecureCore_prepareNftMarket(
    mut env: JNIEnv, _class: JClass, request_json: JString,
) -> jstring {
    let result = read(&mut env, &request_json)
        .and_then(|raw| crate::prepare_nft_market_json(&raw).map_err(|e|e.to_string()));
    output(&mut env, result.unwrap_or_else(error_json))
}

#[unsafe(no_mangle)]
pub extern "system" fn Java_space_kasvault_wallet_SecureCore_describeDotkMarket(
    mut env: JNIEnv,
    _class: JClass,
    request_json: JString,
) -> jstring {
    let result = read(&mut env, &request_json)
        .and_then(|raw| {
            serde_json::from_str::<crate::dotk_market::DescribeRequest>(&raw)
                .map_err(|e| e.to_string())
        })
        .and_then(|r| crate::dotk_market::describe(&r).map_err(|e| e.to_string()))
        .map(|r| r.to_string());
    output(&mut env, result.unwrap_or_else(error_json))
}

#[unsafe(no_mangle)]
pub extern "system" fn Java_space_kasvault_wallet_SecureCore_prepareKaspacomMarket(mut env: JNIEnv, _class: JClass, request_json: JString) -> jstring {
    let result=read(&mut env,&request_json).and_then(|raw|crate::prepare_kaspacom_market_json(&raw).map_err(|e|e.to_string()));
    output(&mut env,result.unwrap_or_else(error_json))
}
#[unsafe(no_mangle)]
pub extern "system" fn Java_space_kasvault_wallet_SecureCore_prepareDotkMarket(
    mut env: JNIEnv,
    _class: JClass,
    request_json: JString,
) -> jstring {
    let result = read(&mut env, &request_json)
        .and_then(|raw| {
            serde_json::from_str::<crate::dotk_market::Request>(&raw).map_err(|e| e.to_string())
        })
        .and_then(|r| crate::dotk_market::prepare(&r).map_err(|e| e.to_string()))
        .and_then(|r| serde_json::to_string(&r).map_err(|e| e.to_string()));
    output(&mut env, result.unwrap_or_else(error_json))
}

#[unsafe(no_mangle)]
pub extern "system" fn Java_space_kasvault_wallet_SecureCore_signDotkMarket(
    mut env: JNIEnv,
    _class: JClass,
    secret: JByteArray,
    request_json: JString,
    review_hash: JString,
) -> jstring {
    let result = (|| {
        let secret = read_secret(&mut env, &secret)?;
        let raw = read(&mut env, &request_json)?;
        let hash = read(&mut env, &review_hash)?;
        let request: crate::dotk_market::Request =
            serde_json::from_str(&raw).map_err(|e| e.to_string())?;
        let signed =
            crate::dotk_market::sign(&secret, &request, &hash).map_err(|e| e.to_string())?;
        serde_json::to_string(&signed).map_err(|e| e.to_string())
    })();
    output(&mut env, result.unwrap_or_else(error_json))
}

#[unsafe(no_mangle)]
pub extern "system" fn Java_space_kasvault_wallet_SecureCore_deriveDotkDeed(
    mut env: JNIEnv,
    _class: JClass,
    request_json: JString,
) -> jstring {
    let result = read(&mut env, &request_json)
        .and_then(|raw| {
            serde_json::from_str::<crate::dotk::Request>(&raw)
                .map_err(|_| "invalid dot.k request".to_string())
        })
        .and_then(|r| crate::dotk::derive(&r).map_err(|e| e.to_string()))
        .and_then(|r| serde_json::to_string(&r).map_err(|e| e.to_string()));
    output(&mut env, result.unwrap_or_else(error_json))
}

#[unsafe(no_mangle)]
pub extern "system" fn Java_space_kasvault_wallet_SecureCore_tangemAddress(
    mut env: JNIEnv,
    _class: JClass,
    public_key_hex: JString,
) -> jstring {
    let result = read(&mut env, &public_key_hex)
        .and_then(|key| tangem_address(&key).map_err(|error| error.to_string()))
        .map(|address| json!({"address": address}).to_string());
    output(&mut env, result.unwrap_or_else(error_json))
}

#[unsafe(no_mangle)]
pub extern "system" fn Java_space_kasvault_wallet_SecureCore_prepareTangemCommit(
    mut env: JNIEnv,
    _class: JClass,
    request_json: JString,
) -> jstring {
    let result = read(&mut env, &request_json)
        .and_then(|raw| {
            serde_json::from_str::<TangemCommitRequest>(&raw)
                .map_err(|_| "invalid Tangem commit request".to_string())
        })
        .and_then(|request| prepare_tangem_commit(&request).map_err(|error| error.to_string()))
        .and_then(|prepared| {
            serde_json::to_string(&prepared).map_err(|_| "serialization failed".to_string())
        });
    output(&mut env, result.unwrap_or_else(error_json))
}

#[unsafe(no_mangle)]
pub extern "system" fn Java_space_kasvault_wallet_SecureCore_finalizeTangemCommit(
    mut env: JNIEnv,
    _class: JClass,
    request_json: JString,
    review_hash: JString,
    signatures_json: JString,
) -> jstring {
    let result = (|| {
        let raw = read(&mut env, &request_json)?;
        let review_hash = read(&mut env, &review_hash)?;
        let signatures_raw = read(&mut env, &signatures_json)?;
        let request: TangemCommitRequest =
            serde_json::from_str(&raw).map_err(|_| "invalid Tangem commit request".to_string())?;
        let signatures: Vec<String> = serde_json::from_str(&signatures_raw)
            .map_err(|_| "invalid Tangem signatures".to_string())?;
        let signed = finalize_tangem_commit(&request, &review_hash, &signatures)
            .map_err(|error| error.to_string())?;
        serde_json::to_string(&signed).map_err(|_| "serialization failed".to_string())
    })();
    output(&mut env, result.unwrap_or_else(error_json))
}

#[unsafe(no_mangle)]
pub extern "system" fn Java_space_kasvault_wallet_SecureCore_prepareTangemReveal(
    mut env: JNIEnv,
    _class: JClass,
    request_json: JString,
) -> jstring {
    let result = read(&mut env, &request_json)
        .and_then(|raw| {
            serde_json::from_str::<TangemRevealRequest>(&raw)
                .map_err(|_| "invalid Tangem reveal request".to_string())
        })
        .and_then(|request| prepare_tangem_reveal(&request).map_err(|error| error.to_string()))
        .and_then(|prepared| {
            serde_json::to_string(&prepared).map_err(|_| "serialization failed".to_string())
        });
    output(&mut env, result.unwrap_or_else(error_json))
}

#[unsafe(no_mangle)]
pub extern "system" fn Java_space_kasvault_wallet_SecureCore_finalizeTangemReveal(
    mut env: JNIEnv,
    _class: JClass,
    request_json: JString,
    review_hash: JString,
    signatures_json: JString,
) -> jstring {
    let result = (|| {
        let raw = read(&mut env, &request_json)?;
        let review_hash = read(&mut env, &review_hash)?;
        let signatures_raw = read(&mut env, &signatures_json)?;
        let request: TangemRevealRequest =
            serde_json::from_str(&raw).map_err(|_| "invalid Tangem reveal request".to_string())?;
        let signatures: Vec<String> = serde_json::from_str(&signatures_raw)
            .map_err(|_| "invalid Tangem signatures".to_string())?;
        let signed = finalize_tangem_reveal(&request, &review_hash, &signatures)
            .map_err(|error| error.to_string())?;
        serde_json::to_string(&signed).map_err(|_| "serialization failed".to_string())
    })();
    output(&mut env, result.unwrap_or_else(error_json))
}

#[unsafe(no_mangle)]
pub extern "system" fn Java_space_kasvault_wallet_SecureCore_prepareKronTransfer(
    mut env: JNIEnv,
    _class: JClass,
    request_json: JString,
) -> jstring {
    let result = read(&mut env, &request_json)
        .and_then(|raw| {
            serde_json::from_str::<KronTransferRequest>(&raw)
                .map_err(|_| "invalid covenant token transfer request".to_string())
        })
        .and_then(|request| {
            prepare_kron_transfer(&request).map_err(|error| error.to_string())
        })
        .and_then(|prepared| {
            serde_json::to_string(&prepared).map_err(|_| "serialization failed".to_string())
        });
    output(&mut env, result.unwrap_or_else(error_json))
}

#[unsafe(no_mangle)]
pub extern "system" fn Java_space_kasvault_wallet_SecureCore_preparePskt(
    mut env: JNIEnv,
    _class: JClass,
    request_json: JString,
) -> jstring {
    let result = read(&mut env, &request_json)
        .and_then(|raw| {
            crate::pskt::parse_pskt_request(&raw).map_err(|error| error.to_string())
        })
        .and_then(|request| prepare_pskt(&request).map_err(|e| e.to_string()))
        .and_then(|prepared| {
            serde_json::to_string(&prepared).map_err(|_| "serialization failed".to_string())
        });
    output(&mut env, result.unwrap_or_else(error_json))
}

#[unsafe(no_mangle)]
pub extern "system" fn Java_space_kasvault_wallet_SecureCore_prepareKcc20Plan(
    mut env: JNIEnv, _class: JClass, request_json: JString,
) -> jstring {
    let result = (|| {
        let raw = read(&mut env, &request_json)?;
        let request: KronTransferRequest = serde_json::from_str(&raw).map_err(|_| "invalid KCC20 plan".to_string())?;
        let prepared = crate::prepare_kcc20_plan(&request).map_err(|e| e.to_string())?;
        serde_json::to_string(&prepared).map_err(|_| "serialization failed".to_string())
    })();
    output(&mut env, result.unwrap_or_else(error_json))
}

#[unsafe(no_mangle)]
pub extern "system" fn Java_space_kasvault_wallet_SecureCore_signKcc20Plan(
    mut env: JNIEnv, _class: JClass, secret: JByteArray, request_json: JString, review_hash: JString,
) -> jstring {
    let result = (|| {
        let secret = read_secret(&mut env, &secret)?;
        let raw = read(&mut env, &request_json)?;
        let hash = read(&mut env, &review_hash)?;
        let request: KronTransferRequest = serde_json::from_str(&raw).map_err(|_| "invalid KCC20 plan".to_string())?;
        let signed = crate::sign_kcc20_plan(&secret, &request, &hash).map_err(|e| e.to_string())?;
        serde_json::to_string(&signed).map_err(|_| "serialization failed".to_string())
    })();
    output(&mut env, result.unwrap_or_else(error_json))
}

#[unsafe(no_mangle)]
pub extern "system" fn Java_space_kasvault_wallet_SecureCore_signPskt(
    mut env: JNIEnv,
    _class: JClass,
    secret: JByteArray,
    request_json: JString,
    review_hash: JString,
) -> jstring {
    let result = (|| {
        let secret = read_secret(&mut env, &secret)?;
        let request_json = read(&mut env, &request_json)?;
        let review_hash = read(&mut env, &review_hash)?;
        let request = crate::pskt::parse_pskt_request(&request_json)
            .map_err(|error| error.to_string())?;
        let signed = sign_pskt(&secret, &request, &review_hash).map_err(|e| e.to_string())?;
        serde_json::to_string(&signed).map_err(|_| "serialization failed".to_string())
    })();
    output(&mut env, result.unwrap_or_else(error_json))
}
use jni::{
    objects::{JByteArray, JClass, JString},
    sys::{jint, jstring},
    JNIEnv,
};

#[unsafe(no_mangle)]
pub extern "system" fn Java_space_kasvault_wallet_SecureCore_describeTrestly(mut env:JNIEnv,_class:JClass,raw:JString)->jstring {
 let result=read(&mut env,&raw).and_then(|r|crate::trestly::describe(&r).map_err(|e|e.to_string())).and_then(|v|serde_json::to_string(&v).map_err(|e|e.to_string()));output(&mut env,result.unwrap_or_else(error_json))
}
#[unsafe(no_mangle)]
pub extern "system" fn Java_space_kasvault_wallet_SecureCore_prepareTrestly(mut env:JNIEnv,_class:JClass,raw:JString)->jstring {
 let result=read(&mut env,&raw).and_then(|r|crate::trestly::prepare(&r).map_err(|e|e.to_string())).and_then(|v|serde_json::to_string(&v).map_err(|e|e.to_string()));output(&mut env,result.unwrap_or_else(error_json))
}
#[unsafe(no_mangle)]
pub extern "system" fn Java_space_kasvault_wallet_SecureCore_signTrestly(mut env:JNIEnv,_class:JClass,secret:JByteArray,raw:JString,hash:JString)->jstring {
 let result=(||{let secret=read_secret(&mut env,&secret)?;let raw=read(&mut env,&raw)?;let hash=read(&mut env,&hash)?;let v=crate::trestly::sign(&secret,&raw,&hash).map_err(|e|e.to_string())?;serde_json::to_string(&v).map_err(|e|e.to_string())})();output(&mut env,result.unwrap_or_else(error_json))
}
use serde_json::json;
use zeroize::{Zeroize, Zeroizing};

fn output(env: &mut JNIEnv, value: String) -> jstring {
    let value = Zeroizing::new(value);
    env.new_string(value.as_str())
        .map(|s| s.into_raw())
        .unwrap_or(std::ptr::null_mut())
}

#[unsafe(no_mangle)]
pub extern "system" fn Java_space_kasvault_wallet_SecureCore_deriveEvmAddress(
    mut env: JNIEnv,
    _class: JClass,
    secret: JByteArray,
) -> jstring {
    let result = read_secret(&mut env, &secret)
        .and_then(|secret| derive_evm_address(&secret).map_err(|error| error.to_string()))
        .map(|address| {
            json!({"address": address, "derivationPath": "m/44'/60'/0'/0/0"}).to_string()
        });
    output(&mut env, result.unwrap_or_else(error_json))
}

#[unsafe(no_mangle)]
pub extern "system" fn Java_space_kasvault_wallet_SecureCore_exportEvmPrivateKey(
    mut env: JNIEnv,
    _class: JClass,
    secret: JByteArray,
) -> jstring {
    let result = read_secret(&mut env, &secret)
        .and_then(|secret| export_evm_private_key(&secret).map_err(|error| error.to_string()))
        .map(|private_key| json!({"privateKey": private_key}).to_string());
    output(&mut env, result.unwrap_or_else(error_json))
}

#[unsafe(no_mangle)]
pub extern "system" fn Java_space_kasvault_wallet_SecureCore_prepareEvmTransaction(
    mut env: JNIEnv,
    _class: JClass,
    request_json: JString,
) -> jstring {
    let result = read(&mut env, &request_json)
        .and_then(|raw| {
            serde_json::from_str::<EvmTransactionRequest>(&raw)
                .map_err(|_| "invalid EVM transaction request".to_string())
        })
        .and_then(|request| prepare_evm_transaction(&request).map_err(|error| error.to_string()))
        .and_then(|prepared| {
            serde_json::to_string(&prepared).map_err(|_| "serialization failed".to_string())
        });
    output(&mut env, result.unwrap_or_else(error_json))
}

#[unsafe(no_mangle)]
pub extern "system" fn Java_space_kasvault_wallet_SecureCore_signEvmTransaction(
    mut env: JNIEnv,
    _class: JClass,
    secret: JByteArray,
    request_json: JString,
    review_hash: JString,
) -> jstring {
    let result = (|| {
        let secret = read_secret(&mut env, &secret)?;
        let raw = read(&mut env, &request_json)?;
        let review_hash = read(&mut env, &review_hash)?;
        let request = serde_json::from_str::<EvmTransactionRequest>(&raw)
            .map_err(|_| "invalid EVM transaction request".to_string())?;
        let signed = sign_evm_transaction(&secret, &request, &review_hash)
            .map_err(|error| error.to_string())?;
        serde_json::to_string(&signed).map_err(|_| "serialization failed".to_string())
    })();
    output(&mut env, result.unwrap_or_else(error_json))
}

#[unsafe(no_mangle)]
pub extern "system" fn Java_space_kasvault_wallet_SecureCore_preparePolicyTransaction(
    mut env: JNIEnv,
    _class: JClass,
    request_json: JString,
) -> jstring {
    let result = read(&mut env, &request_json)
        .and_then(|raw| {
            serde_json::from_str::<PolicyTransactionRequest>(&raw)
                .map_err(|_| "invalid policy transaction request".to_string())
        })
        .and_then(|request| prepare_policy_transaction(&request).map_err(|e| e.to_string()))
        .and_then(|prepared| {
            serde_json::to_string(&prepared).map_err(|_| "serialization failed".to_string())
        });
    output(&mut env, result.unwrap_or_else(error_json))
}

#[unsafe(no_mangle)]
pub extern "system" fn Java_space_kasvault_wallet_SecureCore_signPolicyTransaction(
    mut env: JNIEnv,
    _class: JClass,
    secret: JByteArray,
    request_json: JString,
    review_hash: JString,
) -> jstring {
    let result = (|| {
        let secret = read_secret(&mut env, &secret)?;
        let request_json = read(&mut env, &request_json)?;
        let review_hash = read(&mut env, &review_hash)?;
        let request: PolicyTransactionRequest = serde_json::from_str(&request_json)
            .map_err(|_| "invalid policy transaction request".to_string())?;
        let signed =
            sign_policy_transaction(&secret, &request, &review_hash).map_err(|e| e.to_string())?;
        serde_json::to_string(&signed).map_err(|_| "serialization failed".to_string())
    })();
    output(&mut env, result.unwrap_or_else(error_json))
}

#[unsafe(no_mangle)]
pub extern "system" fn Java_space_kasvault_wallet_SecureCore_prepareInscription(
    mut env: JNIEnv,
    _class: JClass,
    request_json: JString,
) -> jstring {
    let result = read(&mut env, &request_json)
        .and_then(|raw| {
            serde_json::from_str::<InscriptionRequest>(&raw)
                .map_err(|_| "invalid inscription request".to_string())
        })
        .and_then(|request| prepare_inscription(&request).map_err(|e| e.to_string()))
        .and_then(|plan| {
            serde_json::to_string(&plan).map_err(|_| "serialization failed".to_string())
        });
    output(&mut env, result.unwrap_or_else(error_json))
}

#[unsafe(no_mangle)]
pub extern "system" fn Java_space_kasvault_wallet_SecureCore_prepareReveal(
    mut env: JNIEnv,
    _class: JClass,
    request_json: JString,
) -> jstring {
    let result = read(&mut env, &request_json)
        .and_then(|raw| {
            serde_json::from_str::<RevealRequest>(&raw)
                .map_err(|_| "invalid reveal request".to_string())
        })
        .and_then(|request| prepare_reveal(&request).map_err(|e| e.to_string()))
        .and_then(|plan| {
            serde_json::to_string(&plan).map_err(|_| "serialization failed".to_string())
        });
    output(&mut env, result.unwrap_or_else(error_json))
}

#[unsafe(no_mangle)]
pub extern "system" fn Java_space_kasvault_wallet_SecureCore_signReveal(
    mut env: JNIEnv,
    _class: JClass,
    secret: JByteArray,
    request_json: JString,
    review_hash: JString,
) -> jstring {
    let result = (|| {
        let secret = read_secret(&mut env, &secret)?;
        let raw = read(&mut env, &request_json)?;
        let review_hash = read(&mut env, &review_hash)?;
        let request: RevealRequest =
            serde_json::from_str(&raw).map_err(|_| "invalid reveal request".to_string())?;
        let signed = sign_reveal(&secret, &request, &review_hash).map_err(|e| e.to_string())?;
        serde_json::to_string(&signed).map_err(|_| "serialization failed".to_string())
    })();
    output(&mut env, result.unwrap_or_else(error_json))
}

fn error_json(error: impl std::fmt::Display) -> String {
    json!({"error": error.to_string()}).to_string()
}

fn read(env: &mut JNIEnv, value: &JString) -> std::result::Result<Zeroizing<String>, String> {
    env.get_string(value)
        .map(|s| Zeroizing::new(s.into()))
        .map_err(|_| "invalid JNI string".to_string())
}

fn read_secret(
    env: &mut JNIEnv,
    value: &JByteArray,
) -> std::result::Result<Zeroizing<String>, String> {
    let bytes = Zeroizing::new(
        env.convert_byte_array(value)
            .map_err(|_| "invalid JNI secret buffer".to_string())?,
    );
    let zeros = vec![0i8; bytes.len()];
    env.set_byte_array_region(value, 0, &zeros)
        .map_err(|_| "could not clear JNI secret buffer".to_string())?;
    std::str::from_utf8(bytes.as_slice())
        .map(|value| Zeroizing::new(value.to_owned()))
        .map_err(|_| "invalid secret encoding".to_string())
}

#[unsafe(no_mangle)]
pub extern "system" fn Java_space_kasvault_wallet_SecureCore_generateWallet(
    mut env: JNIEnv,
    _class: JClass,
    passphrase: JString,
) -> jstring {
    let result = read(&mut env, &passphrase)
        .map_err(error_json)
        .and_then(|passphrase| {
            generate_wallet_with_passphrase(&passphrase)
                .and_then(|wallet| {
                    serde_json::to_string(&wallet).map_err(|_| crate::CoreError::Serialization)
                })
                .map_err(error_json)
        });
    output(&mut env, result.unwrap_or_else(|error| error))
}

#[unsafe(no_mangle)]
pub extern "system" fn Java_space_kasvault_wallet_SecureCore_importWallet(
    mut env: JNIEnv,
    _class: JClass,
    phrase: JString,
    passphrase: JString,
) -> jstring {
    let result = (|| {
        let phrase = read(&mut env, &phrase)?;
        let passphrase = read(&mut env, &passphrase)?;
        import_wallet_with_passphrase(&phrase, &passphrase)
            .and_then(|wallet| {
                serde_json::to_string(&wallet).map_err(|_| crate::CoreError::Serialization)
            })
            .map_err(|error| error_json(error))
    })();
    output(&mut env, result.unwrap_or_else(error_json))
}

#[unsafe(no_mangle)]
pub extern "system" fn Java_space_kasvault_wallet_SecureCore_importPrivateKey(
    mut env: JNIEnv,
    _class: JClass,
    private_key: JString,
) -> jstring {
    let result = read(&mut env, &private_key)
        .map_err(error_json)
        .and_then(|private_key| {
            import_private_key(&private_key)
                .and_then(|wallet| {
                    serde_json::to_string(&wallet).map_err(|_| crate::CoreError::Serialization)
                })
                .map_err(error_json)
        });
    output(&mut env, result.unwrap_or_else(|error| error))
}

#[unsafe(no_mangle)]
pub extern "system" fn Java_space_kasvault_wallet_SecureCore_exportPrivateKey(
    mut env: JNIEnv,
    _class: JClass,
    secret: JByteArray,
) -> jstring {
    let result = read_secret(&mut env, &secret).and_then(|secret| {
        export_private_key(&secret)
            .map(|private_key| json!({"privateKey": private_key}).to_string())
            .map_err(|error| error.to_string())
    });
    output(&mut env, result.unwrap_or_else(error_json))
}

#[unsafe(no_mangle)]
pub extern "system" fn Java_space_kasvault_wallet_SecureCore_publicKey(
    mut env: JNIEnv,
    _class: JClass,
    secret: JByteArray,
) -> jstring {
    let result = read_secret(&mut env, &secret).and_then(|secret| {
        public_key(&secret)
            .map(|public_key| json!({"publicKey": public_key}).to_string())
            .map_err(|error| error.to_string())
    });
    output(&mut env, result.unwrap_or_else(error_json))
}

#[unsafe(no_mangle)]
pub extern "system" fn Java_space_kasvault_wallet_SecureCore_deriveAddresses(
    mut env: JNIEnv,
    _class: JClass,
    secret: JByteArray,
    coin_type: i32,
    account: i32,
    change: i32,
    start: i32,
    count: i32,
) -> jstring {
    let result = read_secret(&mut env, &secret).and_then(|secret| {
        let values = [coin_type, account, change, start, count];
        if values.iter().any(|value| *value < 0) {
            return Err("invalid HD discovery range".to_string());
        }
        derive_address_range(
            &secret,
            coin_type as u32,
            account as u32,
            change as u32,
            start as u32,
            count as u32,
        )
        .and_then(|addresses| {
            serde_json::to_string(&addresses).map_err(|_| crate::CoreError::Serialization)
        })
        .map_err(|error| error.to_string())
    });
    output(&mut env, result.unwrap_or_else(error_json))
}

#[unsafe(no_mangle)]
pub extern "system" fn Java_space_kasvault_wallet_SecureCore_deriveBackupKeyBytes(
    mut env: JNIEnv,
    _class: JClass,
    password: JByteArray,
    salt: JByteArray,
    version: jint,
) -> jni::sys::jbyteArray {
    let result = (|| {
        let bytes = Zeroizing::new(env.convert_byte_array(&password)
            .map_err(|_| "invalid JNI backup password buffer".to_string())?);
        env.set_byte_array_region(&password, 0, &vec![0i8; bytes.len()])
            .map_err(|_| "could not clear JNI backup password buffer".to_string())?;
        let salt = env.convert_byte_array(&salt).map_err(|_| "invalid backup salt".to_string())?;
        let key = match version {
            2 => derive_backup_key_bytes(&bytes, &salt),
            3 => derive_backup_key_v3_bytes(&bytes, &salt),
            _ => return Err("unsupported backup KDF version".to_string()),
        }.map_err(|error| error.to_string())?;
        env.byte_array_from_slice(key.as_slice()).map(|value| value.into_raw())
            .map_err(|_| "could not return backup key buffer".to_string())
    })();
    match result {
        Ok(array) => array,
        Err(error) => {
            let _ = env.throw_new("java/lang/IllegalStateException", error);
            std::ptr::null_mut()
        }
    }
}

#[unsafe(no_mangle)]
pub extern "system" fn Java_space_kasvault_wallet_SecureCore_prepareTransaction(
    mut env: JNIEnv,
    _class: JClass,
    request_json: JString,
) -> jstring {
    let result = read(&mut env, &request_json)
        .and_then(|raw| {
            serde_json::from_str::<SendRequest>(&raw).map_err(|_| "invalid request".to_string())
        })
        .and_then(|request| prepare_transaction(&request).map_err(|e| e.to_string()))
        .and_then(|prepared| {
            serde_json::to_string(&prepared).map_err(|_| "serialization failed".to_string())
        });
    output(&mut env, result.unwrap_or_else(error_json))
}

#[unsafe(no_mangle)]
pub extern "system" fn Java_space_kasvault_wallet_SecureCore_signTransaction(
    mut env: JNIEnv,
    _class: JClass,
    phrase: JByteArray,
    request_json: JString,
    review_hash: JString,
) -> jstring {
    let result = (|| {
        let phrase = read_secret(&mut env, &phrase)?;
        let request_json = read(&mut env, &request_json)?;
        let review_hash = read(&mut env, &review_hash)?;
        let request: SendRequest =
            serde_json::from_str(&request_json).map_err(|_| "invalid request".to_string())?;
        let signed =
            sign_transaction(&phrase, &request, &review_hash).map_err(|e| e.to_string())?;
        serde_json::to_string(&signed).map_err(|_| "serialization failed".to_string())
    })();
    output(&mut env, result.unwrap_or_else(error_json))
}

#[unsafe(no_mangle)]
pub extern "system" fn Java_space_kasvault_wallet_SecureCore_prepareWyrmGenesis(
    mut env: JNIEnv,
    _class: JClass,
    request_json: JString,
) -> jstring {
    let result = read(&mut env, &request_json)
        .and_then(|raw| {
            serde_json::from_str::<WyrmGenesisRequest>(&raw)
                .map_err(|_| "invalid Covenant Wyrm genesis request".to_string())
        })
        .and_then(|request| prepare_wyrm_genesis(&request).map_err(|error| error.to_string()))
        .and_then(|prepared| {
            serde_json::to_string(&prepared).map_err(|_| "serialization failed".to_string())
        });
    output(&mut env, result.unwrap_or_else(error_json))
}

#[unsafe(no_mangle)]
pub extern "system" fn Java_space_kasvault_wallet_SecureCore_signWyrmGenesis(
    mut env: JNIEnv,
    _class: JClass,
    secret: JByteArray,
    request_json: JString,
    review_hash: JString,
) -> jstring {
    let result = (|| {
        let secret = read_secret(&mut env, &secret)?;
        let raw = read(&mut env, &request_json)?;
        let review_hash = read(&mut env, &review_hash)?;
        let request: WyrmGenesisRequest = serde_json::from_str(&raw)
            .map_err(|_| "invalid Covenant Wyrm genesis request".to_string())?;
        let signed = sign_wyrm_genesis(&secret, &request, &review_hash)
            .map_err(|error| error.to_string())?;
        serde_json::to_string(&signed).map_err(|_| "serialization failed".to_string())
    })();
    output(&mut env, result.unwrap_or_else(error_json))
}

#[unsafe(no_mangle)]
pub extern "system" fn Java_space_kasvault_wallet_SecureCore_prepareWyrmTransition(
    mut env: JNIEnv,
    _class: JClass,
    request_json: JString,
) -> jstring {
    let result = read(&mut env, &request_json)
        .and_then(|raw| {
            serde_json::from_str::<WyrmTransitionRequest>(&raw)
                .map_err(|_| "invalid Covenant Wyrm transition request".to_string())
        })
        .and_then(|request| prepare_wyrm_transition(&request).map_err(|error| error.to_string()))
        .and_then(|prepared| {
            serde_json::to_string(&prepared).map_err(|_| "serialization failed".to_string())
        });
    output(&mut env, result.unwrap_or_else(error_json))
}

#[unsafe(no_mangle)]
pub extern "system" fn Java_space_kasvault_wallet_SecureCore_signWyrmTransition(
    mut env: JNIEnv,
    _class: JClass,
    secret: JByteArray,
    request_json: JString,
    review_hash: JString,
) -> jstring {
    let result = (|| {
        let secret = read_secret(&mut env, &secret)?;
        let raw = read(&mut env, &request_json)?;
        let review_hash = read(&mut env, &review_hash)?;
        let request: WyrmTransitionRequest = serde_json::from_str(&raw)
            .map_err(|_| "invalid Covenant Wyrm transition request".to_string())?;
        let signed = sign_wyrm_transition(&secret, &request, &review_hash)
            .map_err(|error| error.to_string())?;
        serde_json::to_string(&signed).map_err(|_| "serialization failed".to_string())
    })();
    output(&mut env, result.unwrap_or_else(error_json))
}

#[unsafe(no_mangle)]
pub extern "system" fn Java_space_kasvault_wallet_SecureCore_prepareKcc20Transfer(
    mut env: JNIEnv,
    _class: JClass,
    request_json: JString,
) -> jstring {
    let result = read(&mut env, &request_json)
        .and_then(|raw| {
            serde_json::from_str::<Kcc20TransferRequest>(&raw)
                .map_err(|_| "invalid KCC20 transfer request".to_string())
        })
        .and_then(|request| prepare_kcc20_transfer(&request).map_err(|e| e.to_string()))
        .and_then(|prepared| {
            serde_json::to_string(&prepared).map_err(|_| "serialization failed".to_string())
        });
    output(&mut env, result.unwrap_or_else(error_json))
}

#[unsafe(no_mangle)]
pub extern "system" fn Java_space_kasvault_wallet_SecureCore_signKcc20Transfer(
    mut env: JNIEnv,
    _class: JClass,
    secret: JByteArray,
    request_json: JString,
    review_hash: JString,
) -> jstring {
    let result = (|| {
        let secret = read_secret(&mut env, &secret)?;
        let request_json = read(&mut env, &request_json)?;
        let review_hash = read(&mut env, &review_hash)?;
        let request: Kcc20TransferRequest = serde_json::from_str(&request_json)
            .map_err(|_| "invalid KCC20 transfer request".to_string())?;
        let signed =
            sign_kcc20_transfer(&secret, &request, &review_hash).map_err(|e| e.to_string())?;
        serde_json::to_string(&signed).map_err(|_| "serialization failed".to_string())
    })();
    output(&mut env, result.unwrap_or_else(error_json))
}

#[unsafe(no_mangle)]
pub extern "system" fn Java_space_kasvault_wallet_SecureCore_signPersonalMessage(
    mut env: JNIEnv,
    _class: JClass,
    secret: JByteArray,
    address: JString,
    message: JString,
) -> jstring {
    let result = (|| {
        let secret = read_secret(&mut env, &secret)?;
        let address = read(&mut env, &address)?;
        let message = read(&mut env, &message)?;
        sign_personal_message(&secret, &address, &message)
            .map(|signature| json!({"signature": signature}).to_string())
            .map_err(|error| error.to_string())
    })();
    output(&mut env, result.unwrap_or_else(error_json))
}
