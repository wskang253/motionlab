/** VCK §6-1 ④ defense in depth for the cookie-authenticated API proxy: a state-changing request must come from this
 * site. SameSite=Lax already keeps the cookie off cross-site POSTs; this also rejects same-site-but-other-origin pages.
 * Sec-Fetch-Site cannot be set by page scripts; Origin is the fallback; requests with neither (non-browser) pass. */
const SAFE=new Set(['GET','HEAD','OPTIONS']);
export function crossSiteWrite(method:string,headers:{get(name:string):string|null},origin:string){
 if(SAFE.has(method.toUpperCase()))return false;
 const site=headers.get('sec-fetch-site');if(site)return site!=='same-origin';
 const from=headers.get('origin');if(from)return from!==origin;
 return false;
}
