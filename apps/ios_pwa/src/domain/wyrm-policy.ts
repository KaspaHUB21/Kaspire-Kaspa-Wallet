export const wyrmOrigin='https://gothdag.kaslab.space';
export const wyrmMethods=['kaspa_mintCovenantWyrm','kaspa_actCovenantWyrm'];
export const isWyrmOrigin=(origin:unknown)=>typeof origin==='string'&&origin.replace(/\/+$/,'')===wyrmOrigin;
