import csv,re,itertools,json,statistics
from collections import defaultdict
from sklearn.feature_extraction.text import TfidfVectorizer
from rapidfuzz import fuzz
rows=list(csv.DictReader(open('amazon_all.csv')))
cat=[(r['Title'],r['Link'].rstrip('/').split('/')[-1]) for r in rows]
cat=list({s:(t,s) for t,s in cat}.values())
print('catalogue',len(cat))
ROM=r'(?:\s+(?:I{1,3}|IV|V|VI{0,3}|[1-9]))$'
def stem(t): return re.sub(ROM,'',t).strip()
g=defaultdict(list)
for t,s in cat: g[stem(t).lower()].append((t,s))
fam={k:v for k,v in g.items() if len(v)>1}
pairs=[(a,b) for v in fam.values() for a,b in itertools.combinations(v,2)]
print('sibling families',len(fam),'sibling pairs',len(pairs))
# other sibling heuristics: min/max, smallest/largest, first/last, kth etc
OPP=[('minimum','maximum'),('smallest','largest'),('min','max'),('first','last'),('longest','shortest'),('increasing','decreasing'),('left','right')]
def key(t):
    x=t.lower()
    for a,b in OPP: x=re.sub(rf'\b({a}|{b})\b','#',x)
    return x
g2=defaultdict(list)
for t,s in cat: g2[key(t)].append((t,s))
opp=[(a,b) for v in g2.values() if len(v)>1 for a,b in itertools.combinations(v,2) if a[1]!=b[1]]
print('opposite-word pairs',len(opp))
titles=[t for t,_ in cat]
v=TfidfVectorizer(analyzer='char_wb',ngram_range=(3,4),lowercase=True).fit(titles)
X=v.transform(titles); idx={s:i for i,(t,s) in enumerate(cat)}
def cos(a,b): return float((X[idx[a[1]]].multiply(X[idx[b[1]]])).sum())
def rep(name,ps):
    c=[cos(a,b) for a,b in ps]; r=[fuzz.token_set_ratio(a[0],b[0])/100 for a,b in ps]
    print(name,'n=',len(ps),'cos median %.2f min %.2f'%(statistics.median(c),min(c)),'| token_set median %.2f'%statistics.median(r))
    for th in (0.80,0.85,0.90,0.95):
        print('  would auto-merge at cos>=%.2f: %.1f%%'%(th,100*sum(x>=th for x in c)/len(c)),'| token_set>=%.2f: %.1f%%'%(th,100*sum(x>=th for x in r)/len(r)))
rep('numbered siblings',pairs)
rep('opposite-word siblings',opp)
import random; random.seed(1)
rnd=random.sample(list(itertools.combinations(cat,2)),20000)
c=[cos(a,b) for a,b in rnd]; print('random pairs cos p99 %.2f max %.2f'%(sorted(c)[int(.99*len(c))],max(c)))
# paraphrase sanity: lowercase/punct/word-order noise
def para(t):
    w=re.sub(r'[^a-z0-9 ]','',t.lower()).split(); return ' '.join(w[::-1]) if len(w)>2 else ' '.join(w)
pc=[]; 
for t,s in cat:
    X2=v.transform([para(t)]); pc.append(float(X2.multiply(X[idx[s]]).sum()))
print('trivial reorder/punct paraphrase cos median %.2f p10 %.2f'%(statistics.median(pc),sorted(pc)[len(pc)//10]))
json.dump({'sib':[[a[1],b[1]] for a,b in pairs],'opp':[[a[1],b[1]] for a,b in opp]},open('hardneg.json','w'))
print('examples',[ (a[0],b[0]) for a,b in pairs[:5]])
