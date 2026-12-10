import csv,re,itertools
from sklearn.feature_extraction.text import TfidfVectorizer
import numpy as np
rows=list(csv.DictReader(open('amazon_all.csv')))
cat=list({r['Link'].rstrip('/').split('/')[-1]:(r['Title'],r['Link'].rstrip('/').split('/')[-1]) for r in rows}.values())
T=[t for t,_ in cat]
X=TfidfVectorizer(analyzer='char_wb',ngram_range=(3,4)).fit_transform(T)
S=(X@X.T).toarray(); np.fill_diagonal(S,0)
ROM=r'(?:\s+(?:I{1,3}|IV|V|VI{0,3}|[1-9]))$'
def suf(t):
    m=re.search(ROM,t); return m.group(0).strip() if m else ''
def stem(t): return re.sub(ROM,'',t).strip().lower()
OPP=['minimum','maximum','smallest','largest','min','max','first','last','longest','shortest','increasing','decreasing','left','right','even','odd','lowest','highest','add','remove','sum','product']
def words(t): return set(re.findall(r'[a-z]+',t.lower()))
def guard(a,b):
    if stem(a)==stem(b) and suf(a)!=suf(b): return 'numeral'
    wa,wb=words(a),words(b)
    for o in OPP:
        if (o in wa)!=(o in wb) and len((wa^wb))<=2: return 'guardword'
    return None
pairs=[(i,j) for i,j in zip(*np.where(np.triu(S)>=0.85))]
print('pairs cos>=0.85 distinct problems:',len(pairs))
caught={'numeral':0,'guardword':0}; resid=[]
for i,j in pairs:
    g=guard(T[i],T[j])
    if g: caught[g]+=1
    else: resid.append((S[i,j],T[i],T[j]))
print('caught by guards',caught,'residual',len(resid))
for s,a,b in sorted(resid,reverse=True)[:25]: print('%.2f | %s | %s'%(s,a,b))
