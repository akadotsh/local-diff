import React from "react";

export function LoadingStatus({ label, tree = false }: { label: string; tree?: boolean }) {
  return <div className={tree ? "loading-status loading-tree" : "loading-status"} role="status">
    <span className="loading-sr-only">{label}</span>
    {tree ? <div className="loading-tree-rows" aria-hidden="true">
      {[72, 56, 84, 64, 48].map((width, index) => <span key={index} style={{ width: `${width}%` }} />)}
    </div> : <span className="loading-spinner" aria-hidden="true" />}
  </div>;
}
