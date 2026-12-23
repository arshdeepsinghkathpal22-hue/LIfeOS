export function sameCapturedFiles(state,pages,except=''){
 const digests=pages.map(page=>page.digest).sort();
 if(!digests.length||digests.some(digest=>!digest))return null;
 return state.captures.find(capture=>{
  if(capture.id===except)return false;
  const saved=capture.pages?.length?capture.pages.map(page=>page.digest):[capture.pdf?.digest];
  return saved.length===digests.length&&saved.sort().every((digest,i)=>digest===digests[i]);
 });
}

export function actionSourceDigest(pages,page){
 return page?pages[page-1]?.digest:pages.length===1?pages[0].digest:undefined;
}
