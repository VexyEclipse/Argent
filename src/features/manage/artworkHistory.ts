/** Keep the six most recent originals for an item on this device. Image bytes stay out of preferences. */
export type Original = { type: string; at: number; file: File };
export function originals(key: string, append?: Original): Promise<Original[]> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open("argent-image-history", 1);
    request.onupgradeneeded = () => request.result.createObjectStore("images");
    request.onerror = () => reject(request.error);
    request.onblocked = () => reject(new Error("Local artwork history is busy."));
    request.onsuccess = () => {
      const db = request.result;
      try {
        const tx = db.transaction("images", append ? "readwrite" : "readonly");
        const store = tx.objectStore("images");
        let data: Original[] = [];
        const read = store.get(key);
        read.onsuccess = () => {
          data = Array.isArray(read.result) ? read.result : [];
          if (append) {
            data = [append, ...data].slice(0, 6);
            store.put(data, key);
          }
        };
        tx.oncomplete = () => {
          db.close();
          resolve(data);
        };
        tx.onabort = () => {
          db.close();
          reject(tx.error);
        };
      } catch (error) {
        db.close();
        reject(error);
      }
    };
  });
}
