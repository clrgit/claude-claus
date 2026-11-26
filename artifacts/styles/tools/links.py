# Turn "section N" in the body into a link to the h2 with that number
import re,sys
p=sys.argv[1]+'/index.html'; s=open(p).read()
cut=s.rindex('<script>'); body,tail=s[:cut],s[cut:]
ids=dict((n,i) for i,n in re.findall(r'<h2 id="([^"]+)"><span class="num">(\d+)</span>',body))
ma=body.index('<main>')
head,main=body[:ma],body[ma:]
parts=re.split(r'(<a\b.*?</a>|<pre>.*?</pre>|<h2\b.*?</h2>|<[^>]+>)',main,flags=re.S)
n=0
def rep(m):
    global n
    if m.group(2) in ids:
        n+=1; return '<a href="#%s">%s %s</a>'%(ids[m.group(2)],m.group(1),m.group(2))
    return m.group(0)
for i in range(0,len(parts),2):
    parts[i]=re.sub(r'\b([Ss]ections?) (\d+)\b',rep,parts[i])
open(p,'w').write(head+''.join(parts)+tail); print(sys.argv[1],n,'links')
rest=re.findall(r'[Ss]ections? \d+[^<]{0,25}',re.sub(r'<a\b.*?</a>','',''.join(parts),flags=re.S))
print(' unlinked:',rest[:8])
