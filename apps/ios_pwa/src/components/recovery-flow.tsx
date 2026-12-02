import {useEffect,useId,useRef,useState,type FormEvent,type ClipboardEvent} from 'react';
import {wallet} from '../security/client';
import {Button,ErrorBox,Field} from './ui';
import {useSecretSelectionBlock} from '../security/secret-selection';

function RecoveryWord({number,readOnly=false,hidden=false,validate=0}:{number:number;readOnly?:boolean;hidden?:boolean;validate?:number}){
 const input=useRef<HTMLInputElement>(null),version=useRef(0),timer=useRef<ReturnType<typeof setTimeout>|undefined>(undefined),id=useId();
 const [invalid,setInvalid]=useState(false),[suggestions,setSuggestions]=useState<string[]>([]),[focused,setFocused]=useState(false);
 async function inspect(force=false){
  const node=input.current;if(!node||readOnly)return;const word=node.value,request=++version.current;
  try{const result=await wallet.call('wallet.mnemonicWordStatus',{phrase:word});if(request!==version.current)return;
   setInvalid(!!word&&result.invalidWords.length>0&&(force||word.length>=2&&!result.suggestions.length));
   setSuggestions(word.length>=3?result.suggestions:[]);
  }catch{if(request===version.current){setInvalid(!!word);setSuggestions([]);}}
 }
 function choose(word:string){version.current++;clearTimeout(timer.current);input.current!.value=word;setInvalid(false);setSuggestions([]);input.current!.form?.querySelector<HTMLInputElement>(`[name="word${number}"]`)?.focus();}
 useEffect(()=>{const node=input.current;return()=>{version.current++;clearTimeout(timer.current);if(node)node.value='';};},[]);
 useEffect(()=>{if(validate&&!hidden)void inspect(true);},[validate]);
 return <div className={'recovery-word'+(invalid?' invalid':'')} hidden={hidden}>
 <label><span>{number}</span><input ref={input} name={'word'+(number-1)} aria-label={'Recovery word '+number} aria-invalid={invalid} aria-describedby={invalid?id+'-error':undefined} aria-autocomplete={readOnly?undefined:'list'} aria-expanded={focused&&suggestions.length>0} aria-controls={focused&&suggestions.length?id:undefined} autoComplete="off" autoCorrect="off" autoCapitalize="none" spellCheck={false} placeholder={readOnly?'':'word'} readOnly={readOnly} disabled={hidden} required={!readOnly&&!hidden} tabIndex={readOnly?-1:undefined} onInput={e=>{const node=e.currentTarget;node.value=node.value.toLowerCase().replace(/[^a-z]/g,'');version.current++;clearTimeout(timer.current);setInvalid(false);setSuggestions([]);timer.current=setTimeout(()=>void inspect(),60);}} onFocus={()=>{setFocused(true);void inspect();}} onBlur={()=>{void inspect(true);setTimeout(()=>setFocused(false),150);}} onKeyDown={e=>{if(e.key==='Escape'){setSuggestions([]);e.preventDefault();}else if(e.key==='Enter'){e.preventDefault();if(suggestions.length)choose(suggestions[0]);else input.current!.form?.querySelector<HTMLInputElement>(`[name="word${number}"]`)?.focus();}}}/></label>
 {invalid&&<small id={id+'-error'}>Not an English BIP-39 word</small>}
 {!readOnly&&focused&&suggestions.length>0&&<div className="recovery-suggestions" id={id} role="listbox" aria-label={'Suggestions for word '+number}>{suggestions.map(word=><Button role="option" aria-selected={false} type="button" key={word} onMouseDown={e=>e.preventDefault()} onClick={()=>choose(word)}>{word}</Button>)}</div>}
 </div>;
}

function Passphrase({creating}:{creating:boolean}){
 const [enabled,setEnabled]=useState(false),[show,setShow]=useState(false);
 return <div className="recovery-passphrase"><label className="check recovery-passphrase-toggle"><input type="checkbox" name="passphraseEnabled" checked={enabled} onChange={e=>{setEnabled(e.target.checked);setShow(false);}}/>Use an optional BIP-39 passphrase</label>
 {enabled&&<div className="recovery-passphrase-fields"><p className="recovery-warning">WARNING: A passphrase creates a completely different wallet. Losing it or changing capitalization or spaces permanently locks the funds. The recovery words alone are not enough, and Kaspire cannot restore it.</p><p>{creating?'New wallets require an ASCII passphrase (English letters, digits, spaces and ASCII symbols).':'Existing Kaspire Unicode passphrases are imported as exact original UTF-8 bytes, without normalization. Other wallets may use different Unicode normalization.'}</p>
 <Field label="BIP-39 passphrase" name="passphrase" type={show?'text':'password'} required maxLength={1024} autoComplete="off" autoCorrect="off" autoCapitalize="none" spellCheck={false}/>
 <Field label="Confirm passphrase exactly" name="confirmPassphrase" type={show?'text':'password'} required maxLength={1024} autoComplete="off" autoCorrect="off" autoCapitalize="none" spellCheck={false}/>
 <label className="check"><input type="checkbox" checked={show} onChange={e=>setShow(e.target.checked)}/>Show passphrase</label>
 <label className="check recovery-warning"><input type="checkbox" name="passphraseAcknowledged" required/>I stored this passphrase separately from the recovery words</label></div>}
 </div>;
}
function selectedPassphrase(form:HTMLFormElement){const data=new FormData(form);if(!data.has('passphraseEnabled'))return '';const value=String(data.get('passphrase')??'');if(!value)throw Error('Enter a passphrase or turn off the passphrase option.');if(value!==data.get('confirmPassphrase'))throw Error('Passphrases do not match exactly.');if(!data.has('passphraseAcknowledged'))throw Error('Confirm that the passphrase is backed up separately.');return value;}

export function RecoveryFlow({mode,onClose,onReady}:{mode:'create'|'seed';onClose:()=>void;onReady:()=>Promise<void>}){
 useSecretSelectionBlock(true,mode==='create');
 const dialog=useRef<HTMLDialogElement>(null),form=useRef<HTMLFormElement>(null),grid=useRef<HTMLDivElement>(null),phrase=useRef<string|undefined>(undefined),passphrase=useRef(''),positions=useRef<number[]>([]),running=useRef(false);
 const [count,setCount]=useState(mode==='create'?24:0),[phase,setPhase]=useState<'words'|'verify'>('words'),[busy,setBusy]=useState(mode==='create'),[ready,setReady]=useState(mode==='seed'),[error,setError]=useState<unknown>(),[validation,setValidation]=useState(0);
 const title=mode==='seed'?'IMPORT WALLET':phase==='verify'?'VERIFY YOUR BACKUP':'YOUR 24-WORD WALLET';
 function clear(){phrase.current=undefined;passphrase.current='';if(form.current)for(const input of form.current.querySelectorAll<HTMLInputElement>('input'))input.value='';}
 useEffect(()=>{
  const node=dialog.current!;node.showModal();let active=true;
  if(mode==='create')void wallet.call('wallet.beginCreate',{wordCount:24}).then(result=>{if(!active)return;positions.current=result.positions;phrase.current=result.mnemonic;const words=result.mnemonic.split(' ');grid.current?.querySelectorAll<HTMLInputElement>('input').forEach((input,index)=>{input.value=words[index]??'';});phrase.current=undefined;setReady(true);},e=>{if(active)setError(e);}).finally(()=>{if(active)setBusy(false);});
  return()=>{active=false;clear();if(node.open)node.close();if(mode==='create')void wallet.call('wallet.cancelCreate').catch(()=>{});};
 },[]);
 function close(){if(running.current)return;clear();onClose();}
 function changeCount(next:number){if(next<count)grid.current?.querySelectorAll<HTMLInputElement>('input').forEach((input,index)=>{if(index>=next){input.value='';input.dispatchEvent(new Event('input',{bubbles:true}));}});setCount(next);setError(undefined);}
 function paste(event:ClipboardEvent<HTMLDivElement>){const target=event.target as HTMLInputElement;if(target.name!=='word0'||mode!=='seed')return;const words=event.clipboardData.getData('text').trim().toLowerCase().split(/\s+/);if(words.length<2)return;event.preventDefault();if(words.length!==count){setError(Error('Paste exactly '+count+' recovery words into the first field.'));return;}grid.current?.querySelectorAll<HTMLInputElement>('input').forEach((input,index)=>{input.value=words[index]??'';input.dispatchEvent(new Event('input',{bubbles:true}));});setError(undefined);}
 async function submit(event:FormEvent<HTMLFormElement>){event.preventDefault();if(running.current||busy)return;const node=event.currentTarget;setError(undefined);running.current=true;setBusy(true);
  try{
   if(mode==='create'&&phase==='words'){if(!ready)throw Error('Wait for secure word generation.');passphrase.current=selectedPassphrase(node);setPhase('verify');setValidation(0);return;}
   if(mode==='create'){
    const data=new FormData(node);await wallet.call('wallet.finishCreate',{answers:positions.current.map(p=>String(data.get('word'+(p-1))??'')),passphrase:passphrase.current});
   }else{
    if(count!==12&&count!==24)throw Error('Choose 12 or 24 words first.');setValidation(v=>v+1);
    const data=new FormData(node),words=Array.from({length:count},(_,i)=>String(data.get('word'+i)??'').trim().toLowerCase()).join(' '),importPassphrase=selectedPassphrase(node),status=await wallet.call('wallet.mnemonicWordStatus',{phrase:words});
    if(status.invalidWords.length)throw Error('Correct the highlighted recovery words before importing.');
    await wallet.call('wallet.importWallet',{phrase:words,passphrase:importPassphrase});
   }
   clear();onClose();await onReady();
  }catch(e){setError(e);}finally{running.current=false;setBusy(false);}
 }
 return <dialog className="recovery-flow" ref={dialog} aria-labelledby="recovery-title" onCancel={e=>{e.preventDefault();close();}}><form ref={form} onSubmit={event=>void submit(event)} autoComplete="off" aria-busy={busy}>
 <header><h1 id="recovery-title">{title}</h1><p>{mode==='seed'?'Choose 12 or 24 words, then enter your English BIP-39 recovery phrase in order. You can also paste the complete phrase into the first field.':phase==='verify'?'Enter the requested recovery words. Kaspire will create the wallet only after this offline backup check succeeds.':'Write down every word in order. You may then enable an optional BIP-39 passphrase below the 24 words before creating the wallet.'}</p></header>
 <div className="recovery-scroll"><fieldset disabled={busy}>
 {mode==='seed'&&<fieldset className="recovery-length"><legend>RECOVERY PHRASE LENGTH</legend>{[12,24].map(n=><label key={n}><input type="radio" name="wordCount" value={n} checked={count===n} onChange={()=>changeCount(n)}/>{n} WORDS</label>)}</fieldset>}
 {busy&&!ready&&<p role="status">Generating recovery words locally…</p>}
 {(mode==='create'||count>0)&&<><div className="recovery-grid" ref={grid} onPaste={paste} key={phase}>{(phase==='verify'?positions.current:Array.from({length:24},(_,i)=>i+1)).map(number=><RecoveryWord key={number} number={number} readOnly={mode==='create'&&phase==='words'} hidden={mode==='seed'&&number>count} validate={validation}/>)}</div>{phase==='words'&&<Passphrase key={mode} creating={mode==='create'}/>}</>}
 </fieldset></div>
 <div className="recovery-status"><ErrorBox error={error}/></div><footer><Button type="button" className="secondary" disabled={busy} onClick={close}>{phase==='verify'?'Back':'Cancel'}</Button><Button disabled={busy||mode==='create'&&!ready||mode==='seed'&&!count}>{busy?'Please wait…':mode==='seed'?'Import Wallet':phase==='verify'?'Verify & Create':'Create Wallet'}</Button></footer>
 </form></dialog>;
}
