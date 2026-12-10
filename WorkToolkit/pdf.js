function canvasBlob(canvas,type,quality) {
  return new Promise((resolve,reject)=>{
    canvas.toBlob(blob=>blob?resolve(blob):reject(Error('이미지 인코딩 실패')),type,quality);
  });
}
const a4={width:210*72/25.4,height:297*72/25.4,gap:12};
const defaultMargins={top:10,bottom:10,left:10,right:10};
function arrangeImages(images,sheet=a4,margins=defaultMargins) {
  const {top,bottom,left,right}=Object.fromEntries(Object.entries(margins).map(([key,value])=>[key,value*72/25.4]));
  const widthLimit=sheet.width-left-right;
  const heightLimit=sheet.height-top-bottom;
  if(![top,bottom,left,right].every(v=>Number.isFinite(v)&&v>=0)||widthLimit<=0||heightLimit<=0)
    throw Error('A4 여백을 확인하세요.');
  const pages=[];
  let cursor=0,page=[];
  for(const [index,image] of images.entries()){
    const width=Math.min(widthLimit,heightLimit*image.width/image.height);
    const height=width*image.height/image.width;
    if(page.length && cursor+height>heightLimit+1e-8){
      pages.push(page);page=[];cursor=0;
    }
    page.push({index,width,height,x:left+(widthLimit-width)/2,y:sheet.height-top-cursor-height});
    cursor+=height+sheet.gap;
  }
  if(page.length)pages.push(page);
  return pages;
}
function encodePdf(images,margins=defaultMargins) {
  const sheet=a4;
  const pages=arrangeImages(images,sheet,margins);
  if(!pages.length) throw Error('PDF에 넣을 이미지가 없습니다.');
  const encoder=new TextEncoder();
  const blobs=[],offsets=[0];
  let position=0;
  const append=value=>{
    const bytes=typeof value==='string'?encoder.encode(value):value;
    blobs.push(bytes);position+=bytes.byteLength;
  };
  const object=(id,body,stream)=>{
    offsets[id]=position;
    append(id+' 0 obj\n'+body);
    if(stream){append('\nstream\n');append(stream);append('\nendstream');}
    append('\nendobj\n');
  };
  append('%PDF-1.4\n');
  append(new Uint8Array([37,226,227,207,211,10]));
  const pageId=i=>3+images.length+2*i;
  object(1,'<< /Type /Catalog /Pages 2 0 R >>');
  object(2,'<< /Type /Pages /Count '+pages.length+' /Kids ['+pages.map((_,i)=>pageId(i)+' 0 R').join(' ')+'] >>');
  images.forEach(({width,height,bytes},i)=>{
    object(3+i,'<< /Type /XObject /Subtype /Image /Width '+width+' /Height '+height+
      ' /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length '+bytes.byteLength+' >>',bytes);
  });
  pages.forEach((items,i)=>{
    const id=pageId(i);
    const resources=items.map(({index})=>'/I'+index+' '+(3+index)+' 0 R').join(' ');
    object(id,'<< /Type /Page /Parent 2 0 R /MediaBox [0 0 '+sheet.width+' '+sheet.height+
      '] /Resources << /XObject << '+resources+' >> >> /Contents '+(id+1)+' 0 R >>');
    const draw=items.map(({index,width,height,x,y})=>
      'q '+width.toFixed(3)+' 0 0 '+height.toFixed(3)+' '+x.toFixed(3)+' '+y.toFixed(3)+' cm /I'+index+' Do Q\n').join('');
    const bytes=encoder.encode(draw);
    object(id+1,'<< /Length '+bytes.byteLength+' >>',bytes);
  });
  const xref=position;
  append('xref\n0 '+offsets.length+'\n0000000000 65535 f \n');
  for(const offset of offsets.slice(1)) append(String(offset).padStart(10,'0')+' 00000 n \n');
  append('trailer\n<< /Size '+offsets.length+' /Root 1 0 R >>\nstartxref\n'+xref+'\n%%EOF\n');
  return new Blob(blobs,{type:'application/pdf'});
}
async function makeImagePdf(blobs,margins=defaultMargins) {
  const images=[];
  const canvas=document.createElement('canvas');
  for(const {blob,cssWidth} of blobs){
    const image=await createImageBitmap(blob);
    try{
      canvas.width=image.width;canvas.height=image.height;
      const ctx=canvas.getContext('2d',{alpha:false});
      ctx.fillStyle='#fff';ctx.fillRect(0,0,image.width,image.height);
      ctx.drawImage(image,0,0);
      const jpeg=await canvasBlob(canvas,'image/jpeg',.96);
      images.push({width:image.width,height:image.height,cssWidth,bytes:new Uint8Array(await jpeg.arrayBuffer())});
    } finally {image.close();}
  }
  canvas.width=canvas.height=0;
  return encodePdf(images,margins);
}
