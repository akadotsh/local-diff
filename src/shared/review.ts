export type DiffSelection = { start:number; end:number; side?:'additions'|'deletions'; endSide?:'additions'|'deletions' };

function unescapeGitPath(raw: string) {
  return raw.replace(/\\([\\"abfnrtv]|[0-7]{3}(?:\\[0-7]{3})*)/g, (_match, seq: string) => {
    const escapes: Record<string, string> = { '\\': '\\', '"': '"', a: '\x07', b: '\b', f: '\f', n: '\n', r: '\r', t: '\t', v: '\v' };
    if (seq in escapes) return escapes[seq];
    return new TextDecoder().decode(Uint8Array.from(seq.split('\\'), byte => parseInt(byte, 8)));
  });
}

export function patchFileName(patch: string): string {
  const fileLine = patch.split('\n', 1)[0] || patch.split('\n').find(line => line.startsWith('diff --git ')) || '';
  const quoted = fileLine.match(/^diff --git (?:"a\/((?:\\.|[^"\\])+)"|a\/(.+?)) (?:"b\/((?:\\.|[^"\\])+)"|b\/(.+))$/);
  if (!quoted) return 'unknown';
  if (quoted[3] !== undefined) return unescapeGitPath(quoted[3]);
  if (quoted[4] !== undefined) return quoted[4];
  if (quoted[1] !== undefined) return unescapeGitPath(quoted[1]);
  return quoted[2] || 'unknown';
}

export function selectionContext(patch:string, selection:DiffSelection) {
  const filename = patchFileName(patch);
  let oldLine=0,newLine=0; const rows:{old:number;next:number;text:string;oldSide:boolean;newSide:boolean}[]=[];
  for(const line of patch.split('\n')) {
    const hunk=line.match(/^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/);
    if(hunk){oldLine=Number(hunk[1]);newLine=Number(hunk[2]);continue}
    if(!oldLine&&!newLine)continue;
    if(line.startsWith('-')){rows.push({old:oldLine++,next:-1,text:line.slice(1),oldSide:true,newSide:false});continue}
    if(line.startsWith('+')){rows.push({old:-1,next:newLine++,text:line.slice(1),oldSide:false,newSide:true});continue}
    if(line.startsWith(' ')){rows.push({old:oldLine++,next:newLine++,text:line.slice(1),oldSide:true,newSide:true});continue}
    if(line.startsWith('\\'))continue;
    oldLine=0;newLine=0;
  }
  const side=selection.side==='deletions'?'old':'new';
  const lines=rows.filter(row=>{const lineNumber=side==='old'?row.old:row.next;return lineNumber>=selection.start&&lineNumber<=selection.end&&(side==='old'?row.oldSide:row.newSide)});
  return {filename,start:selection.start,end:selection.end,side,code:lines.map(line=>line.text).join('\n')};
}

export function reviewMessage(repo:string, context:ReturnType<typeof selectionContext>, question:string) {
  const filename=context.filename.startsWith(repo+'/')?context.filename.slice(repo.length+1):context.filename;
  return `Please review this selected code context.\nRepository: ${repo}\nFile: ${filename}\nLines: ${context.start}${context.end===context.start?'':`–${context.end}`} (${context.side} side)\n\n\`\`\`\n${context.code}\n\`\`\`${question.trim()?`\n\nQuestion: ${question.trim()}`:''}`;
}
