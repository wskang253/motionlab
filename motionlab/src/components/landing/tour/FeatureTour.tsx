'use client';
import {InteractiveAppPreview,type PreviewScreen} from '../AppPreview';
/** The tour mounts the same exported application as the offline edition. */
export function FeatureTour({initial='upload'}:{initial?:PreviewScreen}){return <InteractiveAppPreview initial={initial}/>;}
