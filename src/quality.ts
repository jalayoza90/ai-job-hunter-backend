import {z} from 'zod';
export const settings=z.strictObject({target:z.int().min(80).max(100).default(85),maxRevisions:z.int().min(0).max(2).default(1),costCap:z.number().min(0).max(1000).default(0)});
const clean=(s:string)=>s.toLowerCase().replace(/\s+/g,' ').trim();
const tokens=(s:string)=>[...new Set(clean(s).match(/[\p{L}0-9+#]{3,}/gu)??[])].filter(t=>!['required','must','with','and','for','the','our','have','from','are','you','this','your','will','skills','preferred'].includes(t));
export function assess(expected:{sections:{heading:string,lines:string[]}[]},pages:string[],description:string,email:string,phone:string,target:number){
 const text=clean(pages.join(' '));
 const words=new Set(tokens(text));
 const reference=clean(expected.sections.flatMap(s=>[s.heading,...s.lines]).join(' '));
 const readable=!!text;
 const supported=readable&&reference===text;
 const contact=text.includes(clean(email))&&text.includes(clean(phone));
 const structure=expected.sections.length>=2&&expected.sections.every(s=>text.includes(clean(s.heading)));
 const keywords=tokens(description);
 const missing=keywords.filter(k=>!words.has(k));
 const mandatory=description.split(/[;.!?\n]+/).filter(s=>/\b(must|required|essential|mandatory|minimum)\b/i.test(s));
 const gaps=mandatory.filter(s=>!tokens(s).length||tokens(s).some(k=>!words.has(k)));
 const coverage=keywords.length?Math.round(100*(1-missing.length/keywords.length)):0;
 const score=Math.round(coverage*.6+Number(contact)*20+Number(structure)*20);
 const passed=readable&&supported&&contact&&structure&&!gaps.length&&score>=target;
 return {method:'Single-column v1. Keyword overlap 60%, contact 20%, headings 20%. Internal estimate only. No ATS guarantee.',
  score,coverage,target,missing,gaps,contact,structure,supported,readable,passed,state:passed?'checked':'needs_intervention'};
}
