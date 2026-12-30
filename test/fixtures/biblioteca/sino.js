const { EventEmitter } = require('node:events');
const sino = new EventEmitter();
sino.on('toca', (vezes) => {
  const dobro = vezes * 2;
  console.log(dobro);
});
sino.emit('toca', 2);
sino.emit('toca', 3);
console.log('fim');
