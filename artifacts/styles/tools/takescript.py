# Copy the comment CSS and script of the shared style (styles/prick-review.html)
# into an artifact. Run in artifacts/: python3 styles/tools/takescript.py NAME [BLOCKS]
# keeping that artifact's name, LABELS table and commentable-block selector
import sys
name=sys.argv[1]; extra=sys.argv[2] if len(sys.argv)>2 else ''
src=open('styles/prick-review.html').read()
css=src[src.index('  /* comments: a pencil'):src.index('</style>')]
a=src.rindex('<script>'); script=src[a:src.index('</script>',a)+9]
p=name+'/index.html'; s=open(p).read()
ma=s.rindex('<script>'); mine=s[ma:]
la=mine.index('  var LABELS = {'); lb=mine.index('  };',la)+5
la2=script.index('  var LABELS = {'); lb2=script.index('  };',la2)+5
script=script[:la2]+mine[la:lb]+script[lb2:]
x="var NAME = 'ARTIFACT-NAME';"; assert script.count(x)==1
script=script.replace(x,"var NAME = '%s';"%name)
if extra:   # extra block classes, eg ".note, .quote"
    x="main.querySelectorAll('h1, h2[id], h3, p, li, tr, .note, .quote')"; assert script.count(x)==1
    script=script.replace(x,"main.querySelectorAll('h1, h2[id], h3, p, li, tr, %s')"%extra)
    x="li:hover > .pc, .note:hover > .pc, .quote:hover > .pc,"; assert css.count(x)==1
    css=css.replace(x,"li:hover > .pc, "+", ".join(c.strip()+":hover > .pc" for c in extra.split(','))+",")
s=s[:s.index('  /* comments: a pencil')]+css+s[s.index('</style>'):ma].rstrip('\n')+'\n'+script+'\n'
open(p,'w').write(s); print(name,'ok')
