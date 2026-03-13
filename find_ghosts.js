const WORDS = require('fs').readFileSync(__dirname + '/words_freq.txt','utf8').trim().split('\n');
const map = new Map();
for (const w of WORDS) {
  const key = w.split('').sort().join('');
  if (!map.has(key)) map.set(key, []);
  map.get(key).push(w);
}
const MATRIX = {
  q:[0,0],w:[0,1],e:[0,2],r:[0,3],t:[0,4],y:[0,5],u:[0,6],i:[0,7],o:[0,8],p:[0,9],
  a:[1,0],s:[1,1],d:[1,2],f:[1,3],g:[1,4],h:[1,5],j:[1,6],k:[1,7],l:[1,8],
  z:[2,0],x:[2,1],c:[2,2],v:[2,3],b:[2,4],n:[2,5],m:[2,6],
};
console.log('=== GHOSTING (rectangle in matrix) ===');
for (const [key, words] of map) {
  if (key.length !== 3) continue;
  const letters = key.split('');
  if (!letters.every(l => MATRIX[l])) continue;
  const pos = letters.map(l => MATRIX[l]);
  const rows = new Set(pos.map(p => p[0]));
  const cols = new Set(pos.map(p => p[1]));
  if (rows.size === 2 && cols.size === 2) console.log(words.join('/'), letters.join('+'));
}
console.log('\n=== SAFE (no rectangle) ===');
let count = 0;
for (const [key, words] of map) {
  if (key.length !== 3) continue;
  const letters = key.split('');
  if (!letters.every(l => MATRIX[l])) continue;
  const pos = letters.map(l => MATRIX[l]);
  const rows = new Set(pos.map(p => p[0]));
  const cols = new Set(pos.map(p => p[1]));
  if (!(rows.size === 2 && cols.size === 2)) {
    console.log(words.join('/'), letters.join('+'));
    if (++count > 20) break;
  }
}
