// Rebuild the Windows multi-size icon from the same vector used on the web.
import {chromium} from 'playwright';
import {readFile,writeFile} from 'node:fs/promises';
const assets=new URL('../assets/',import.meta.url);
const svg=await readFile(new URL('yggdrasil.svg',assets),'base64');
const browser=await chromium.launch({channel:'chrome',headless:true});
try {
  const page=await browser.newPage();
  const sizes=[16,20,24,32,40,48,64,96,128,256];
  const frames=[];
  for(const size of sizes){
    const data=await page.evaluate(async({svg,size})=>{
      const image=new Image(size,size);
      image.src='data:image/svg+xml;base64,'+svg;
      await image.decode();
      const canvas=document.createElement('canvas');
      canvas.width=canvas.height=size;
      canvas.getContext('2d').drawImage(image,0,0,size,size);
      return canvas.toDataURL().split(',')[1];
    },{svg,size});
    frames.push(Buffer.from(data,'base64'));
  }
  const header=Buffer.alloc(6+16*sizes.length);
  header.writeUInt16LE(1,2);header.writeUInt16LE(sizes.length,4);
  let offset=header.length;
  sizes.forEach((size,i)=>{
    const start=6+i*16;
    header[start]=header[start+1]=size%256;
    header.writeUInt16LE(1,start+4);header.writeUInt16LE(32,start+6);
    header.writeUInt32LE(frames[i].length,start+8);header.writeUInt32LE(offset,start+12);
    offset+=frames[i].length;
  });
  await writeFile(new URL('yggdrasil.ico',assets),Buffer.concat([header,...frames]));
  await writeFile(new URL('yggdrasil.png',assets),frames.at(-1));
}finally{await browser.close();}
