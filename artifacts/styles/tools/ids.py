import sys,subprocess,re,html,json
name=sys.argv[1]; S=sys.argv[2]
s=open(name+'/index.html').read()
t='''<script>setTimeout(function(){
 function textOf(e){var c=e.cloneNode(true);Array.prototype.forEach.call(c.querySelectorAll('.pc,.cm,tr.cm-row'),function(x){x.remove()});return c.textContent.replace(/\\s+/g,' ').trim()}
 function hash(s){var h=5381;for(var i=0;i<s.length;i++)h=((h*33)^s.charCodeAt(i))>>>0;return h.toString(36)}
 var main=document.querySelector('main'),section='top',seen={},out=[];
 Array.prototype.forEach.call(main.querySelectorAll('h1, h2[id], h3, p, li, tr, .rec, .note, .quote'),function(e){
  if(e.id==='cm-store'||e.closest('.cm'))return; if(e.classList.contains('cm-row'))return;
  var t=textOf(e).replace(/\\s*✎( \\d+)?\\s*$/,'');
  if(e.tagName==='H2'){section=e.id;out.push([section,section,t]);return}
  if(e.tagName==='TR'&&!e.querySelector('td'))return; if(!t)return;
  var id=section+':'+hash(t);while(seen[id])id+='x';seen[id]=true;out.push([section,id,t.slice(0,90)]);});
 var pre=document.createElement('pre');pre.id='ids';pre.textContent=JSON.stringify(out);document.body.appendChild(pre);
},300);</script>'''
open(S+'/ids.html','w').write('<meta charset="utf-8">'+s[:s.rindex('<script>')]+t)
d=subprocess.run(['google-chrome','--headless=new','--disable-gpu','--no-sandbox','--virtual-time-budget=3000','--dump-dom','file://'+S+'/ids.html'],capture_output=True,text=True).stdout
m=re.search(r'<pre id="ids">(.*?)</pre>',d,re.S)
json.dump(json.loads(html.unescape(m.group(1))),open(S+'/ids-'+name+'.json','w'))
print(len(json.load(open(S+'/ids-'+name+'.json'))),'items')
