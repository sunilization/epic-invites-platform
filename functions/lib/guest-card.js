const encoder = new TextEncoder();
const width = 1200;
const height = 630;
const crcTable = Uint32Array.from({length:256},(_,byte)=>{
  for(let bit=0;bit<8;bit++) byte = (byte >>> 1) ^ (byte & 1 ? 0xedb88320 : 0);
  return byte >>> 0;
});

function chunk(type, data) {
  const bytes = new Uint8Array(data.length + 12);
  const view = new DataView(bytes.buffer);
  view.setUint32(0,data.length);
  bytes.set(encoder.encode(type),4);
  bytes.set(data,8);
  let crc=0xffffffff;
  for(let index=4;index<bytes.length-4;index++) crc=(crc >>> 8)^crcTable[(crc^bytes[index])&255];
  view.setUint32(bytes.length-4,(crc^0xffffffff)>>>0);
  return bytes;
}

export async function guestCard(qr) {
  const stride=1+width*3;
  const pixels=new Uint8Array(stride*height);
  const rectangle=(left,top,w,h,color)=>{
    for(let y=top;y<top+h;y++) for(let x=left;x<left+w;x++) {
      const i=y*stride+1+x*3;
      pixels[i]=color[0]; pixels[i+1]=color[1]; pixels[i+2]=color[2];
    }
  };
  const maroon=[69,19,33], gold=[226,188,110], cream=[255,249,232];
  rectangle(0,0,width,height,maroon);
  rectangle(34,34,1132,562,gold);
  rectangle(38,38,1124,554,maroon);
  rectangle(49,49,1102,532,[139,90,67]);
  rectangle(51,51,1098,528,maroon);
  rectangle(156,144,310,342,gold);
  rectangle(162,150,298,330,maroon);
  // Golden E brand mark.
  rectangle(228,220,23,190,gold);
  rectangle(251,220,145,21,gold);
  rectangle(251,303,114,21,gold);
  rectangle(251,389,145,21,gold);
  const modules=qr.getModuleCount();
  const cell=Math.floor(394/(modules+8));
  const size=(modules+8)*cell;
  const left=835-Math.floor(size/2),top=315-Math.floor(size/2);
  rectangle(left-5,top-5,size+10,size+10,gold);
  rectangle(left,top,size,size,cream);
  for(let row=0;row<modules;row++) for(let col=0;col<modules;col++) {
    if(qr.isDark(row,col)) rectangle(left+(col+4)*cell,top+(row+4)*cell,cell,cell,maroon);
  }
  const header=new Uint8Array(13),info=new DataView(header.buffer);
  info.setUint32(0,width); info.setUint32(4,height); header.set([8,2],8);
  const compressed=new Uint8Array(await new Response(
    new Blob([pixels]).stream().pipeThrough(new CompressionStream('deflate'))
  ).arrayBuffer());
  return new Response(new Blob([
    Uint8Array.of(137,80,78,71,13,10,26,10),chunk('IHDR',header),chunk('IDAT',compressed),chunk('IEND',new Uint8Array()),
  ]),{ headers:{'Content-Type':'image/png','Cache-Control':'private, no-store',
    'X-Content-Type-Options':'nosniff','X-Robots-Tag':'noindex'} });
}
