import {BUILD_ID} from '../../lib/build';
// The build this deployment serves. Open tabs compare it with the build they were loaded from (UpdateNotice).
export const dynamic='force-dynamic';
export function GET(){return Response.json({build:BUILD_ID},{headers:{'cache-control':'no-store'}});}
