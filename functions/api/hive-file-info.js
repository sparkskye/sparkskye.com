// The Hive Apps Script lists file IDs but may omit dates and sizes.
export async function onRequestGet({request,env}) {
  const ids = [...new Set((new URL(request.url).searchParams.get("ids")||"").split(","))];
  if (ids.length>30 || ids.some(id=>!/^[-_a-zA-Z0-9]{10,160}$/.test(id)))
    return new Response(null,{status:400});
  const key = env.GOOGLE_API_KEY || env.DRIVE_API_KEY;
  if (!key) return new Response(null,{status:503});
  const boundary = "drive_"+crypto.randomUUID();
  const parts = ids.map(id=>[
    "--"+boundary,"Content-Type: application/http","",
    "GET /drive/v3/files/"+id+"?fields=id,size,createdTime&key="+encodeURIComponent(key)+" HTTP/1.1","",""
  ].join("\r\n"));
  const response = await fetch("https://www.googleapis.com/batch/drive/v3",{
    method:"POST",headers:{"Content-Type":"multipart/mixed; boundary="+boundary},
    body:parts.join("")+"--"+boundary+"--\r\n"
  });
  const delimiter = response.headers.get("content-type")?.match(/boundary="?([^";\s]+)/i)?.[1];
  if (!response.ok || !delimiter) return new Response(null,{status:502});
  const files=[];
  for(const part of (await response.text()).split("--"+delimiter)) {
    if(!/HTTP\/\d\.\d 200\b/.test(part)) continue;
    try {
      const file=JSON.parse(part.slice(part.indexOf("{")).trim());
      if(ids.includes(file.id)) files.push({id:file.id,size:file.size,createdTime:file.createdTime});
    } catch {}
  }
  if(!files.length) return new Response(null,{status:502});
  return Response.json(files,{headers:{"Cache-Control":"public, max-age=900"}});
}
