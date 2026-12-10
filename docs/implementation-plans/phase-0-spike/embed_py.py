import sys,csv,time,json,numpy as np,onnxruntime as ort
from tokenizers import Tokenizer
name,onnxfile,out=sys.argv[1:4]
d='/tmp/spike/models/'+name
rows=list(csv.DictReader(open('/tmp/spike/amazon_all.csv')))
cat=list({r['Link'].rstrip('/').split('/')[-1]:r['Title'] for r in rows}.items())
T=[t for _,t in cat]
tok=Tokenizer.from_file(d+'/tokenizer.json'); tok.enable_truncation(512); tok.enable_padding()
so=ort.SessionOptions(); so.intra_op_num_threads=2; so.inter_op_num_threads=1
t0=time.time(); s=ort.InferenceSession(d+'/onnx/'+onnxfile,so,providers=['CPUExecutionProvider']); load=time.time()-t0
names=[i.name for i in s.get_inputs()]
def emb(batch):
    e=tok.encode_batch(batch); ids=np.array([x.ids for x in e],dtype=np.int64); am=np.array([x.attention_mask for x in e],dtype=np.int64)
    f={'input_ids':ids,'attention_mask':am}
    if 'token_type_ids' in names: f['token_type_ids']=np.zeros_like(ids)
    h=s.run(['last_hidden_state'],f)[0][:,0]
    return h/np.linalg.norm(h,axis=1,keepdims=True)
emb(T[:8])  # warmup
BS=32; t0=time.time(); E=np.vstack([emb(T[i:i+BS]) for i in range(0,len(T),BS)]); dt=time.time()-t0
import resource
print(json.dumps({'runtime':'python-onnxruntime','model':name,'file':onnxfile,'texts':len(T),'seconds':round(dt,2),'texts_per_s':round(len(T)/dt,1),'load_s':round(load,2),'peak_rss_mb':round(resource.getrusage(resource.RUSAGE_SELF).ru_maxrss/1024)}))
np.save(out,E); json.dump(cat,open('/tmp/spike/cat.json','w'))
