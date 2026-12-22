// Concatenate ordered source fragments into one installable userscript.
const fs=require('node:fs'),path=require('node:path');
const root=path.resolve(__dirname,'..');
const dir=path.join(root,'src/meta-media-downloader');
const names=['00-header.js','10-runtime.js','20-threads.js','30-instagram.js','40-facebook.js','90-entry.js'];
const generated=names.map(n=>fs.readFileSync(path.join(dir,n),'utf8')).join('');
new Function(generated);
const target=path.join(root,'scripts/meta-media-downloader.user.js');
if(process.argv.includes('--check')){
  if(fs.readFileSync(target,'utf8')!==generated)throw Error('Generated userscript is out of date; run node tools/build-meta-media-downloader.cjs');
  console.log('Generated userscript matches source fragments.');
}else{fs.writeFileSync(target,generated);console.log('Built '+target);}
