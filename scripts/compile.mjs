import fs from 'node:fs';
import solc from 'solc';
const out = JSON.parse(solc.compile(JSON.stringify({language:'Solidity',sources:{'Sim.sol':{content:fs.readFileSync('sim/Sim.sol','utf8')}},
  settings:{optimizer:{enabled:true,runs:200},evmVersion:'paris',outputSelection:{'*':{'*':['abi','evm.deployedBytecode.object']}}}})));
if (out.errors?.some(e=>e.severity==='error')) throw new Error(out.errors.map(e=>e.formattedMessage).join('\n'));
const c = out.contracts['Sim.sol'].Sim;
fs.writeFileSync('src/sim.json', JSON.stringify({abi:c.abi, code:'0x'+c.evm.deployedBytecode.object}));
console.log('code bytes', c.evm.deployedBytecode.object.length/2);
