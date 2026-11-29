import type {ReactNode} from 'react';

/** Shared page hierarchy; actions keep their own state and event handlers. */
export function PageHeader({eyebrow,title,description,actions,children,className=''}:{
  eyebrow?:ReactNode;title:ReactNode;description?:ReactNode;actions?:ReactNode;children?:ReactNode;className?:string;
}) {
  return <header className={`page-intro screen-header ${className}`}>
    <div className="screen-header-copy">
      {eyebrow&&<span className="eyebrow">{eyebrow}</span>}
      <h1>{title}</h1>
      {description&&<p>{description}</p>}
      {children}
    </div>
    {actions&&<div className="screen-header-actions">{actions}</div>}
  </header>;
}

export function SectionHeader({title,description,actions}:{title:ReactNode;description?:ReactNode;actions?:ReactNode}) {
  return <div className="section-heading section-header">
    <div><h2>{title}</h2>{description&&<p>{description}</p>}</div>
    {actions&&<div className="section-header-actions">{actions}</div>}
  </div>;
}
