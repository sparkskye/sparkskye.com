import os, json, io, hashlib, base64, requests
from PIL import Image
from google.oauth2.credentials import Credentials
from googleapiclient.discovery import build
from googleapiclient.http import MediaIoBaseUpload
from playwright.sync_api import sync_playwright

origin = os.environ["PREVIEW_SITE"].rstrip("/")
auth = json.loads(os.environ["PREVIEW_AUTH"])
drive = build("drive","v3",credentials=Credentials.from_authorized_user_info(auth["credentials"]))
folder = auth["folder_id"]
def api(path, **params):
    r=requests.get(origin+"/api/"+path,params=params,timeout=120);r.raise_for_status();return r.json()
def items(data):
    return data.get("items",[])+[i for g in data.get("groups",[]) for i in g.get("items",[])]
def fileurl(id): return "/api/file?id="+id+"&inline=1"
def allowed(i):
    # Rendered previews are permitted for showcase items; original files are not published.
    if i.get("kind") in ("skin", "cape", "model"): return True
    return not i.get("showcaseOnly") and not any(str(f.get("name","")).strip().startswith("?") for f in [i,*i.get("files",{}).values(),*i.get("formats",[]),*i.get("variations",[])] if isinstance(f,dict))
def listing():
    for i in api("art",category="all").get("items",[]):
        k=i.get("kind")
        if k not in ("skin","cape","model") or not allowed(i):continue
        f=i.get("files",{})
        f=f.get("image") if k in ("skin","cape") else f.get("gltf") or f.get("glb")
        if not f or not (f.get("id") or f.get("fileId")):
            print("Missing source file:", i.get("name"), flush=True)
            continue
        f["id"] = f.get("id") or f["fileId"]
        print("Eligible:", i.get("name"), k, flush=True)
        yield "art-"+f["id"],dict(kind=k,url=f.get("previewUrl") or fileurl(f["id"]),metadata=i.get("wearableMetadata"),metadataUrl=i.get("animationMetadataUrl"))

def fingerprint(spec):
    h=hashlib.sha256(json.dumps(spec,sort_keys=True).encode())
    for url in [spec["url"],spec.get("metadataUrl")]:
        if not url:continue
        r=requests.get(origin+url if url.startswith("/") else url,timeout=120,stream=True);r.raise_for_status()
        for chunk in r.iter_content(65536):h.update(chunk)
    return h.hexdigest()
def upload(name, data, mime, old=None, props=None):
    media=MediaIoBaseUpload(io.BytesIO(data),mimetype=mime,resumable=False)
    body={"name":name,"appProperties":props or {}}
    if old:return drive.files().update(fileId=old,body=body,media_body=media,fields="id").execute()["id"]
    return drive.files().create(body={**body,"parents":[folder]},media_body=media,fields="id").execute()["id"]
existing={}
token=None
while True:
    res=drive.files().list(q="'"+folder+"' in parents and trashed=false",fields="nextPageToken,files(id,name,appProperties)",pageToken=token).execute()
    existing.update({f["name"]:f for f in res.get("files",[])})
    token=res.get("nextPageToken")
    if not token:break
manifest={}
failures=0
with sync_playwright() as p:
    browser=p.chromium.launch(args=["--use-gl=angle","--use-angle=swiftshader","--enable-unsafe-swiftshader"])
    page=browser.new_page(viewport={"width":512,"height":512},device_scale_factor=1)
    page.set_default_timeout(120000)
    seen=set()
    pending=list(listing())
    print(f'Portfolio previews: {len(pending)}',flush=True)
    for index,(key,spec) in enumerate(pending,1):
        print(f'[{index}/{len(pending)}] {spec["kind"]} {key}',flush=True)
        if key in seen:continue
        seen.add(key)
        old=existing.get(key+".png") or existing.get(key+".gif")
        try:
            digest=fingerprint(spec)
            if old and old.get("appProperties",{}).get("source")==digest:
                manifest[key]={"id":old["id"],"ext":old["name"].split(".")[-1],"version":digest[:16]}
                print("Reused",key,flush=True);continue
            page.goto(origin+"/tools/embed-previews/render.html",wait_until="load")
            page.wait_for_function("typeof window.capturePreview === 'function'")
            result=page.evaluate("spec=>window.capturePreview(spec)",spec)
            frames=[Image.open(io.BytesIO(base64.b64decode(f))).convert("RGB") for f in result["frames"]]
            ext="gif" if len(frames)>1 else "png"
            buf=io.BytesIO()
            if ext=="gif":
                delay=max(20,round(1000/result["fps"]/10)*10)
                durations=[delay]*len(frames);durations[0]*=max(1,result["hold"])
                frames[0].save(buf,format="GIF",save_all=True,append_images=frames[1:],duration=durations,loop=0,optimize=True)
            else:frames[0].save(buf,format="PNG",optimize=True)
            id=upload(key+"."+ext,buf.getvalue(),"image/"+ext,old and old["id"],{"source":digest})
            manifest[key]={"id":id,"ext":ext,"version":digest[:16]}
            print("Generated",key,ext,flush=True)
        except Exception as e:
            failures+=1
            print("Failed",key,type(e).__name__,str(e)[:300],flush=True)
            if old:manifest[key]={"id":old["id"],"ext":old["name"].split(".")[-1],"version":old.get("appProperties",{}).get("source","")[:16]}
    browser.close()
if not manifest:raise SystemExit("No previews generated; manifest not replaced")
name="manifest.json"
id=upload(name,json.dumps(manifest).encode(),"application/json",existing.get(name,{}).get("id"))
print("MANIFEST_ID="+id)
print("Failed items:",failures)
if failures: raise SystemExit("Some previews failed; see item logs")
