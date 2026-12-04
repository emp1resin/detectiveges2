let opening;
function database() {
  if (!opening) opening = new Promise((resolve, reject) => {
    const request = indexedDB.open('perekat-editorial-rooms-v1', 1);
    request.onupgradeneeded = () => {
      const db = request.result;
      db.createObjectStore('rooms', {keyPath: 'code'}).createIndex('creator', 'creator', {unique: true});
      db.createObjectStore('photos');
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => { opening = undefined; reject(request.error); };
  });
  return opening;
}

async function transaction(table, mode, perform) {
  const db = await database();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(table, mode);
    let result;
    tx.oncomplete = () => resolve(result);
    tx.onabort = () => reject(tx.error || new Error('Не удалось сохранить комнату.'));
    perform(tx.objectStore(table), value => { result = value; });
  });
}
function read(table, key, index) {
  return transaction(table, 'readonly', (store, done) => {
    const request = (index ? store.index(index) : store).get(key);
    request.onsuccess = () => done(request.result);
  });
}
export const roomStore = {
  async load(code) { return (await read('rooms', code))?.state; },
  async byCreator(creator) { return (await read('rooms', creator, 'creator'))?.state; },
  insert(state, creator) {
    return transaction('rooms', 'readwrite', (store, done) => {
      const request = store.add({code:state.code, creator, state});
      request.onsuccess = () => done(true);
      request.onerror = event => {
        if (request.error.name === 'ConstraintError') { event.preventDefault(); done(false); }
      };
    });
  },
  save(state, expected) {
    return transaction('rooms', 'readwrite', (store, done) => {
      const read = store.get(state.code);
      read.onsuccess = () => {
        if (read.result?.state.version !== expected) return done(false);
        store.put({...read.result, state}).onsuccess = () => done(true);
      };
    });
  },
  putPhoto(code, id, bytes) {
    return transaction('photos', 'readwrite', (store, done) => {
      store.put(bytes, [code, id]).onsuccess = () => done(true);
    });
  },
  getPhoto(code, id) { return read('photos', [code, id]); }
};
