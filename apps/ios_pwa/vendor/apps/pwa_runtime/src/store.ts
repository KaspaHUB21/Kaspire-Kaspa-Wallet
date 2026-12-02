export interface AtomicStore {
  read(): Promise<{envelope?: Envelope; summary?: unknown}>;
  commit(envelope: Envelope, summary: unknown): Promise<void>;
  readBiometric?(): Promise<any>;
  writeBiometric?(record:any, vaultSalt:number[]): Promise<void>;
}
export interface Envelope {
  format: 'kaspire-ios-vault-v1';
  kdf: 'argon2id-v19'; memoryKiB: 32768; iterations: 3; parallelism: 1;
  salt: number[]; iv: number[]; ciphertext: number[];
  encoding?: 'journal-gzip-v1';
}

export class BrowserVaultStore implements AtomicStore {
  private opening?: Promise<IDBDatabase>;
  private database(): Promise<IDBDatabase> {
    return this.opening ??= new Promise((resolve, reject) => {
      const request = indexedDB.open('kaspire-ios-v1', 1);
      request.onupgradeneeded = () => request.result.createObjectStore('records');
      request.onsuccess = () => {
        const db = request.result;
        db.onversionchange = () => { db.close(); this.opening = undefined; };
        resolve(db);
      };
      request.onerror = () => { this.opening = undefined; reject(Error('Wallet storage could not be opened.')); };
      request.onblocked = () => {this.opening=undefined;reject(Error('Close other Kaspire windows before opening wallet storage.'));};
    });
  }
  async read() {
    const db = await this.database();
    return new Promise<{envelope?: Envelope; summary?: unknown}>((resolve, reject) => {
      const tx = db.transaction('records', 'readonly'), records = tx.objectStore('records');
      const encrypted = records.get('encrypted'), publicInfo = records.get('summary');
      tx.oncomplete = () => resolve({envelope: encrypted.result, summary: publicInfo.result});
      tx.onabort = tx.onerror = () => reject(Error('Wallet storage read failed. Nothing was erased.'));
    });
  }
  async commit(envelope: Envelope, summary: unknown) {
    const db = await this.database();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction('records', 'readwrite',{durability:'strict'}), records = tx.objectStore('records');
      const old=records.get('encrypted');
      old.onsuccess=()=>{if(old.result&&JSON.stringify(old.result.salt)!==JSON.stringify(envelope.salt))records.delete('biometric');};
      records.put(envelope, 'encrypted'); records.put(summary, 'summary');
      tx.oncomplete = () => resolve();
      tx.onabort = tx.onerror = () => reject(Error('Encrypted wallet could not be saved. The previous record remains preserved.'));
    });
  }
  async readBiometric(){
    const db=await this.database();
    return new Promise<any>((resolve,reject)=>{const tx=db.transaction('records','readonly'),r=tx.objectStore('records').get('biometric');
      tx.oncomplete=()=>resolve(r.result);tx.onabort=tx.onerror=()=>reject(Error('Face ID settings could not be read.'));});
  }
  async writeBiometric(record:any,vaultSalt:number[]){
    const db=await this.database();
    await new Promise<void>((resolve,reject)=>{const tx=db.transaction('records','readwrite',{durability:'strict'}),records=tx.objectStore('records'),r=records.get('encrypted');
      r.onsuccess=()=>{if(JSON.stringify(r.result?.salt)!==JSON.stringify(vaultSalt)){tx.abort();return;}
        if(record)records.put(record,'biometric');else records.delete('biometric');};
      tx.oncomplete=()=>resolve();tx.onabort=tx.onerror=()=>reject(Error('Wallet changed before Face ID settings were saved.'));});
  }
}
