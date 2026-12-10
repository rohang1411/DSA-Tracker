import json,re,random,itertools,numpy as np,onnxruntime as ort
from tokenizers import Tokenizer
from sklearn.feature_extraction.text import TfidfVectorizer
cat=json.load(open('/tmp/spike/cat.json')); slug=[s for s,_ in cat]; T=[t for _,t in cat]; idx={s:i for i,s in enumerate(slug)}
hn=json.load(open('/tmp/spike/hardneg.json'))
sib=[(idx[a],idx[b]) for a,b in hn['sib']]; opp=[(idx[a],idx[b]) for a,b in hn['opp']]
X=TfidfVectorizer(analyzer='char_wb',ngram_range=(3,4)).fit_transform(T); S=(X@X.T).toarray(); np.fill_diagonal(S,0)
ROM=r'(?:\s+(?:I{1,3}|IV|V|VI{0,3}|[1-9]))$'
def suf(t):
    m=re.search(ROM,t); return m.group(0).strip() if m else ''
stem=lambda t:re.sub(ROM,'',t).strip().lower()
OPP=['minimum','maximum','smallest','largest','min','max','first','last','longest','shortest','increasing','decreasing','left','right','even','odd','lowest','highest','add','remove','sum','product']
words=lambda t:set(re.findall(r'[a-z]+',t.lower()))
def guard(a,b):
    if stem(a)==stem(b) and suf(a)!=suf(b): return 'numeral'
    wa,wb=words(a),words(b)
    for o in OPP:
        if (o in wa)!=(o in wb) and len(wa^wb)<=2: return 'guardword'
allhi=[(i,j) for i,j in zip(*np.where(np.triu(S)>=0.85))]
resid=[(i,j) for i,j in allhi if not guard(T[i],T[j])]
STOP={'a','an','the','of','in','to','with','from'}
def para(t): return ' '.join(w for w in re.sub(r'[^a-z0-9 ]',' ',t.lower()).split() if w not in STOP)
random.seed(1); rnd=random.sample(list(itertools.combinations(range(len(T)),2)),20000)
def load(name,f):
    d='/tmp/spike/models/'+name; tok=Tokenizer.from_file(d+'/tokenizer.json'); tok.enable_truncation(512); tok.enable_padding()
    so=ort.SessionOptions(); so.intra_op_num_threads=2
    s=ort.InferenceSession(d+'/onnx/'+f,so,providers=['CPUExecutionProvider']); nm=[i.name for i in s.get_inputs()]
    def emb(L):
        out=[]
        for i in range(0,len(L),32):
            e=tok.encode_batch(L[i:i+32]); ids=np.array([x.ids for x in e],dtype=np.int64); am=np.array([x.attention_mask for x in e],dtype=np.int64)
            fd={'input_ids':ids,'attention_mask':am}
            if 'token_type_ids' in nm: fd['token_type_ids']=np.zeros_like(ids)
            h=s.run(['last_hidden_state'],fd)[0][:,0]; out.append(h/np.linalg.norm(h,axis=1,keepdims=True))
        return np.vstack(out)
    return emb
TH=(0.80,0.85,0.90,0.95,0.98)
res={}
for lab,name,f in [('bge-small fp32','bge-small-en-v1.5','model.onnx'),('bge-small int8','bge-small-en-v1.5','model_quantized.onnx'),('granite-small fp32','granite-embedding-small-english-r2-ONNX','model.onnx'),('granite-small int8','granite-embedding-small-english-r2-ONNX','model_quantized.onnx')]:
    emb=load(name,f); E=emb(T); P=emb([para(t) for t in T]); r={}
    cs=lambda ps:np.array([E[i]@E[j] for i,j in ps])
    for k,ps in [('numbered siblings',sib),('opposite-word',opp),('lexical>=0.85 pairs (all)',allhi),('residual after guards',resid),('random pairs',rnd)]:
        c=cs(ps); r[k]={'n':len(ps),'median':float(np.median(c)),'p99':float(np.percentile(c,99)),'over':{str(t):float((c>=t).mean()*100) for t in TH}}
    pc=np.einsum('ij,ij->i',E,P)
    r['reworded positives']={'n':len(pc),'median':float(np.median(pc)),'p10':float(np.percentile(pc,10)),'recall':{str(t):float((pc>=t).mean()*100) for t in TH}}
    res[lab]=r
json.dump(res,open('/tmp/spike/overmerge.json','w'),indent=1)
for lab,r in res.items():
    print('##',lab)
    for k,v in r.items():
        if k=='reworded positives': print('  %-26s n=%d median %.3f p10 %.3f | recall'%(k,v['n'],v['median'],v['p10']),' '.join('%s:%.1f%%'%(t,x) for t,x in v['recall'].items()))
        else: print('  %-26s n=%d median %.3f p99 %.3f | over-merge'%(k,v['n'],v['median'],v['p99']),' '.join('%s:%.1f%%'%(t,x) for t,x in v['over'].items()))
print('counts: sib',len(sib),'opp',len(opp),'resid',len(resid),'allhi',len(allhi))
