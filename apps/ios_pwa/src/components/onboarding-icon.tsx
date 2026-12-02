type Kind='add'|'key'|'password'|'restore'|'shield'|'install';
// Code-native icons matching the Flutter Material actions; no external icon
// request or raster replacement is needed on the welcome screen.
export function OnboardingIcon({kind}:{kind:Kind}){
 const paths:Record<Kind,React.ReactNode>={
  add:<path d="M12 5v14M5 12h14"/>,
  key:<><circle cx="7.5" cy="12" r="4"/><path d="M11.5 12H21m-3 0v3m-3-3v2"/></>,
  password:<><path d="M3 18h18M5 6v6m-2-4 4 2m0-2-4 2M12 6v6m-2-4 4 2m0-2-4 2M19 6v6m-2-4 4 2m0-2-4 2"/></>,
  restore:<><path d="M4.5 8a8 8 0 1 1-.2 7M1.5 8h4v-4M12 7v5l-3 2"/></>,
  shield:<path d="M12 3 4 6v6c0 5 8 9 8 9s8-4 8-9V6Z"/>,
  install:<><path d="M9 3h9a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-9m3-3h5M3 7h8M8 4l3 3-3 3M5 11v9"/></>
 };
 return <svg className="onboarding-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">{paths[kind]}</svg>;
}
