import { onRequest as fileHandler } from "./file.js";
import { validItemKey, isBot, incrementItem } from "../_lib/item-stats.js";

export async function onRequest(context) {
  const url = new URL(context.request.url);
  const id = url.searchParams.get("id");
  if (!id) return new Response("Missing id",{status:400});
  const fileUrl = new URL(context.request.url);
  fileUrl.pathname = "/api/file";
  const response = await fileHandler({request:new Request(fileUrl,context.request),env:context.env});
  const key = url.searchParams.get("item");
  const range = context.request.headers.get("Range");
  // Count successful attachment responses, not inline previews, HEAD requests,
  // later byte ranges, crawler requests, or failed download attempts.
  if (response.ok && context.request.method==="GET" && validItemKey(key) &&
      !key.startsWith("editing:") && !isBot(context.request) &&
      (!range || /^bytes=0-/i.test(range)) &&
      !url.searchParams.has("inline") &&
      /^attachment/i.test(response.headers.get("Content-Disposition")||"")) {
    try { await incrementItem(context.env?.ITEM_STATS,key,"downloads"); }
    catch(error) { console.warn("Download counter unavailable",error?.message); }
  }
  if (validItemKey(key)) {
    // Each tracked download must reach the counter, even when the file is unchanged.
    const headers = new Headers(response.headers);
    headers.set("Cache-Control","no-store");
    return new Response(response.body,{status:response.status,statusText:response.statusText,headers});
  }
  return response;
}
