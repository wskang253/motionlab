/** The public website is a product guide. It never forwards video/account requests.
 * Offline exports exclude .ts routes; their local FastAPI server owns /api instead. */
export const dynamic='force-dynamic';
function retired(){return Response.json({code:'OFFLINE_APP_REQUIRED',detail:'웹 분석 서비스는 종료되었습니다. 오프라인판에서 영상을 분석해 주세요.'},{status:410,headers:{'cache-control':'no-store'}});}
export {retired as GET,retired as POST,retired as PUT,retired as PATCH,retired as DELETE,retired as HEAD,retired as OPTIONS};
