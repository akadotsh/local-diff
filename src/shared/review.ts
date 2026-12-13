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
  const side: 'old' | 'new' = selection.side==='deletions'?'old':'new';
  const lines=rows.filter(row=>{const lineNumber=side==='old'?row.old:row.next;return lineNumber>=selection.start&&lineNumber<=selection.end&&(side==='old'?row.oldSide:row.newSide)});
  return {filename,start:selection.start,end:selection.end,side,code:lines.map(line=>line.text).join('\n')};
}

export function patchLineTotals(patch: string): { added: number; deleted: number } {
  let added = 0;
  let deleted = 0;
  let oldRem = 0;
  let newRem = 0;
  let start = 0;
  while (start < patch.length) {
    let end = patch.indexOf('\n', start);
    if (end < 0) end = patch.length;
    if (oldRem > 0 || newRem > 0) {
      const code = patch.charCodeAt(start);
      if (code === 43 /* + */) {
        added++;
        if (newRem > 0) newRem--;
      } else if (code === 45 /* - */) {
        deleted++;
        if (oldRem > 0) oldRem--;
      } else if (code === 32 /* space */) {
        if (oldRem > 0) oldRem--;
        if (newRem > 0) newRem--;
      } else if (code !== 92 /* \ */) {
        oldRem = 0;
        newRem = 0;
      }
    } else if (patch.charCodeAt(start) === 64 /* @ */ && patch.startsWith('@@ -', start)) {
      const match = patch.slice(start, end).match(/^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/);
      if (match) {
        oldRem = match[2] === undefined ? 1 : Number(match[2]);
        newRem = match[4] === undefined ? 1 : Number(match[4]);
      }
    }
    start = end + 1;
  }
  return { added, deleted };
}

export function reviewMessage(repo:string, context:ReturnType<typeof selectionContext>, question:string) {
  const filename=context.filename.startsWith(repo+'/')?context.filename.slice(repo.length+1):context.filename;
  return `Please review this selected code context.\nRepository: ${repo}\nFile: ${filename}\nLines: ${context.start}${context.end===context.start?'':`–${context.end}`} (${context.side} side)\n\n\`\`\`\n${context.code}\n\`\`\`${question.trim()?`\n\nQuestion: ${question.trim()}`:''}`;
}

export function reviewBatchMarkdown(repository: string, notes: readonly {
  id: string;
  context: ReturnType<typeof selectionContext>;
  body: string;
  queued: boolean;
}[]) {
  const comments = notes.filter(note => note.queued && note.body.trim()).map(note => ({
    id: note.id,
    ...note.context,
    comment: note.body.trim(),
  }));
  // Escape backticks so a code excerpt or comment cannot close the Markdown fence.
  const json = JSON.stringify({ repository, comments }, null, 2).replaceAll(String.fromCharCode(96), '\\u0060');
  return '# Review comments\n\n```json\n' + json + '\n```\n';
}
