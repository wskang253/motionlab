import type {LucideIcon} from 'lucide-react';

/** A single clear destination, with native button keyboard/disabled behavior. */
export function ActionCard({icon:Icon,title,description,onClick,primary=false,disabled=false}:{
  icon:LucideIcon;title:string;description:string;onClick:()=>void;primary?:boolean;disabled?:boolean;
}) {
  return <button type="button" className={`action-card${primary?' action-card-primary':''}`} onClick={onClick} disabled={disabled}>
    <span className="action-card-icon" aria-hidden="true"><Icon size={24}/></span>
    <span className="action-card-copy"><strong>{title}</strong><span>{description}</span></span>
  </button>;
}
