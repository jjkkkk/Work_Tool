// Npay batch receipts can contain a portrait receipt inside one very wide JPEG.
async function fitIntegratedReceipt(pdf){
  if(pdf.getPageCount()!==1)return pdf;
  const page=pdf.getPages()[0];
  const objects=page.node.Resources()?.lookup(PDFLib.PDFName.of('XObject'));
  if(!objects || objects.keys().length!==1)return pdf;
  const image=objects.lookup(objects.keys()[0]);
  if(image?.dict?.get(PDFLib.PDFName.of('Filter'))?.toString()!=='/DCTDecode')return pdf;
  const bitmap=await createImageBitmap(new Blob([image.getContents()],{type:'image/jpeg'}));
  try{
    const stream=page.node.Contents();
    if(!(stream instanceof PDFLib.PDFRawStream))return pdf;
    const ops=new TextDecoder().decode(PDFLib.decodePDFRawStream(stream).decode());
    if(!/^\s*(?:[.\d\s-]+(?:w|G)\s*)*q\s+[.\d-]+ 0 0 [.\d-]+ [.\d-]+ [.\d-]+ cm\s+\/\w+ Do\s+Q\s*$/.test(ops))return pdf;
    const canvas=document.createElement('canvas');
    canvas.width=bitmap.width;canvas.height=bitmap.height;
    const ctx=canvas.getContext('2d');
    ctx.drawImage(bitmap,0,0);
    const pixels=ctx.getImageData(0,0,canvas.width,canvas.height).data;
    let left=canvas.width,right=-1,top=canvas.height,bottom=-1;
    for(let y=0;y<canvas.height;y++){
      for(let x=0;x<canvas.width;x++){
        const i=(y*canvas.width+x)*4;
        if(Math.min(pixels[i],pixels[i+1],pixels[i+2])<235){
          top=Math.min(top,y);bottom=Math.max(bottom,y);left=Math.min(left,x);right=Math.max(right,x);
        }
      }
    }
    if(right<left)return pdf;
    top=Math.max(0,top-8);bottom=Math.min(canvas.height-1,bottom+8);
    left=Math.max(0,left-20);right=Math.min(canvas.width-1,right+20);
    const crop=document.createElement('canvas');
    crop.width=right-left+1;crop.height=bottom-top+1;
    crop.getContext('2d').drawImage(bitmap,left,top,crop.width,crop.height,0,0,crop.width,crop.height);
    const output=await PDFLib.PDFDocument.create();
    const jpeg=await new Promise(resolve=>crop.toBlob(resolve,'image/jpeg',.98));
    const content=await output.embedJpg(await jpeg.arrayBuffer());
    const sheet=output.addPage([595.28,841.89]);
    const scale=Math.min((sheet.getWidth()-32)/crop.width,(sheet.getHeight()-72)/crop.height);
    const width=crop.width*scale,height=crop.height*scale;
    sheet.drawImage(content,{x:(sheet.getWidth()-width)/2,y:(sheet.getHeight()-height)/2,width,height});
    return output;
  }finally{bitmap.close();}
}
