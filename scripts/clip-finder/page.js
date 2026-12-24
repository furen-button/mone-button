// 確認ページ（output/clip-finder/index.html）。file:// で開き、選んだ結果をコマンドにして貼り戻す。
export function pageHtml({ candidates, updatedAt, warning }) {
  const json = JSON.stringify(candidates).replace(/</gu, '\\u003c');
  const warn = String(warning ?? '').replace(/&/gu, '&amp;').replace(/</gu, '&lt;');
  return `<!doctype html>
<html lang="ja"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>カテゴリに足せそうなクリップ</title>
<style>
:root{color-scheme:light dark}
body{font:15px/1.6 system-ui,sans-serif;max-width:960px;margin:0 auto;padding:16px 16px 180px}
h1{font-size:20px;margin:0 0 4px}.sub{opacity:.75;margin:0 0 12px}.warn{color:#c33;white-space:pre-wrap}
nav{display:flex;flex-wrap:wrap;gap:6px;margin:12px 0}
button{font:inherit;padding:4px 12px;border:1px solid #8888;border-radius:6px;background:transparent;color:inherit;cursor:pointer}
button[aria-pressed=true]{background:#7a4fb5;border-color:#7a4fb5;color:#fff}
article{border-top:1px solid #8884;padding:12px 0}article.drop{opacity:.45}
.head{display:flex;flex-wrap:wrap;gap:8px;align-items:center}.head b{font-size:16px}
.title{opacity:.75;font-size:13px}.speech{margin:6px 0;padding-left:10px;border-left:3px solid #7a4fb5}
.chat{font-size:13px;opacity:.85}.tag{font-size:12px;border:1px solid #8888;border-radius:4px;padding:0 6px}
footer{position:fixed;inset:auto 0 0;background:Canvas;border-top:1px solid #8888;padding:10px 16px}
footer div{max-width:960px;margin:auto}textarea{width:100%;box-sizing:border-box;height:64px;font:12px/1.4 monospace}
</style></head><body>
<h1>カテゴリに足せそうなクリップ</h1>
<p class="sub">更新 ${updatedAt}・<span id="count"></span></p>
${warn ? `<p class="warn">⚠️ ${warn}</p>` : ''}
<nav id="cats" aria-label="カテゴリ"></nav><nav id="opts"></nav>
<main id="list"></main>
<footer><div><span id="sum"></span> <button id="copy">コマンドをコピー</button>
<textarea id="cmd" readonly aria-label="反映するコマンド"></textarea></div></footer>
<script>
const all=${json};
const KEY='mone-clip-finder';
let picks={};try{picks=JSON.parse(localStorage.getItem(KEY))||{}}catch{}
let cat='',onlyNew=false,sort='date';
const el=(tag,props={},...kids)=>{const e=Object.assign(document.createElement(tag),props);e.append(...kids);return e};
const hms=s=>[s/3600|0,(s/60|0)%60,s%60].map((n,i)=>i?String(n).padStart(2,'0'):n).join(':');
const toggle=(text,on,click)=>{const b=el('button',{textContent:text,onclick:click});b.setAttribute('aria-pressed',on);return b};
const pool=()=>all.filter(c=>!onlyNew||c.isNew);
function nav(){
  const n={};for(const c of pool())n[c.category]=(n[c.category]||0)+1;
  document.getElementById('cats').replaceChildren(toggle('すべて '+pool().length,!cat,()=>{cat='';draw()}),
    ...Object.entries(n).map(([k,v])=>toggle(k+' '+v,cat===k,()=>{cat=k;draw()})));
  document.getElementById('opts').replaceChildren(toggle('🆕 新着だけ '+all.filter(c=>c.isNew).length,onlyNew,()=>{onlyNew=!onlyNew;draw()}),
    toggle('人数の多い順',sort==='users',()=>{sort=sort==='users'?'date':'users';draw()}));
}
function card(c){
  const url=t=>'https://www.youtube.com/watch?v='+c.videoId+'&t='+Math.max(0,t)+'s';
  const a=el('article',{className:picks[c.id]||''});
  const set=v=>{picks[c.id]===v?delete picks[c.id]:picks[c.id]=v;localStorage.setItem(KEY,JSON.stringify(picks));a.replaceWith(card(c));foot()};
  a.append(el('div',{className:'head'},el('b',{textContent:c.category}),
    el('a',{href:url(c.at-20),target:'_blank',rel:'noopener',textContent:'▶ '+hms(Math.max(0,c.at-20))+' から見る'}),
    el('span',{textContent:c.users?c.users+' 人':'コメント'}),
    ...(c.isNew?[el('span',{className:'tag',textContent:'🆕'})]:[]),
    ...(c.clip?[el('span',{className:'tag',textContent:'既存クリップ '+c.clip+' にカテゴリを足す'})]:[]),
    toggle('追加',picks[c.id]==='add',()=>set('add')),toggle('見送り',picks[c.id]==='drop',()=>set('drop'))),
    el('div',{className:'title',textContent:c.uploadDate.replace(/(....)(..)(..)/,'$1-$2-$3')+' '+c.title}));
  if(c.speech)a.append(el('div',{className:'speech',textContent:c.speech}));
  a.append(el('div',{className:'chat',textContent:[...c.chat,...c.comments.map(t=>'💬 '+t)].join(' ／ ')}));
  return a;
}
function foot(){
  const of=v=>all.filter(c=>picks[c.id]===v).map(c=>c.id);
  const add=of('add'),drop=of('drop');
  document.getElementById('sum').textContent='追加 '+add.length+'・見送り '+drop.length;
  document.getElementById('cmd').value=add.length+drop.length?'npm run clipFinder -- apply'+(add.length?" --add '"+add.join(',')+"'":'')+(drop.length?" --drop '"+drop.join(',')+"'":''):'';
}
function draw(){
  nav();
  const list=pool().filter(c=>!cat||c.category===cat);
  if(sort==='users')list.sort((a,b)=>b.users-a.users);
  document.getElementById('count').textContent=list.length+' 件';
  document.getElementById('list').replaceChildren(...list.map(card));foot();
}
document.getElementById('copy').onclick=()=>{const t=document.getElementById('cmd');t.select();navigator.clipboard?navigator.clipboard.writeText(t.value):document.execCommand('copy')};
draw();
</script></body></html>
`;
}
