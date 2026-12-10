const crcTable=Uint32Array.from({length:256},(_,i)=>{
  for(let bit=0;bit<8;bit++) i=(i>>>1)^((i&1)?0xedb88320:0);
  return i;
});
function crc32(bytes) {
  let crc=0xffffffff;
  for(const byte of bytes) crc=(crc>>>8)^crcTable[(crc^byte)&255];
  return (crc^0xffffffff)>>>0;
}
function makeZip(files) {
  const content=[], index=[];
  let offset=0, indexSize=0;
  if (files.length>65535) throw Error('ZIP entries');
  for (const {name,bytes} of files) {
    const filename=new TextEncoder().encode(name), crc=crc32(bytes);
    const local=new DataView(new ArrayBuffer(30)), central=new DataView(new ArrayBuffer(46));
    local.setUint32(0,0x04034b50,true); local.setUint16(4,20,true); local.setUint16(6,0x800,true);
    local.setUint16(12,33,true); local.setUint32(14,crc,true); local.setUint32(18,bytes.length,true); local.setUint32(22,bytes.length,true); local.setUint16(26,filename.length,true);
    central.setUint32(0,0x02014b50,true); central.setUint16(4,20,true); central.setUint16(6,20,true); central.setUint16(8,0x800,true);
    central.setUint16(14,33,true); central.setUint32(16,crc,true); central.setUint32(20,bytes.length,true); central.setUint32(24,bytes.length,true);
    central.setUint16(28,filename.length,true); central.setUint32(42,offset,true);
    content.push(local.buffer,filename,bytes); index.push(central.buffer,filename);
    offset+=local.byteLength+filename.length+bytes.length; indexSize+=central.byteLength+filename.length;
  }
  if (offset+indexSize+22>0xffffffff) throw Error('ZIP size');
  const end=new DataView(new ArrayBuffer(22));
  end.setUint32(0,0x06054b50,true); end.setUint16(8,files.length,true); end.setUint16(10,files.length,true);
  end.setUint32(12,indexSize,true); end.setUint32(16,offset,true);
  return new Blob([...content,...index,end.buffer],{type:'application/zip'});
}
