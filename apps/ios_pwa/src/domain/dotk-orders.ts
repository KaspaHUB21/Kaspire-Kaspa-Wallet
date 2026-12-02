/** Display only: never change the name that is committed to a signed contract. */
export function dotkDisplayName(value:unknown){const name=String(value??'');return name.endsWith('.k')?name:name+'.k';}
export function dotkBareDisplayName(value:unknown){return dotkDisplayName(value).slice(0,-2);}
