/*
 * Where the install runs, for the pages: on AWS, or on a server of one's own (server/place.ts),
 * which has no regions, no prices and no machines but itself, and where an app is a running
 * program, not a function.
 *
 * It's the same for every page an install serves and never changes, so it's a constant: the server
 * that draws the page knows it from its environment, and tells the browser on `<html>`
 * (routes/__root.tsx), which is there before any script runs.
 */

export const onServer: boolean = typeof document === 'undefined' ? process.env.FORKRAIL_SERVER === '1' : document.documentElement.dataset.place === 'server'

/** This dashboard's own project (deploy/aws/dashboard.sh, or a server's setup), which the control function refuses to delete. */
export const DASHBOARD_PROJECT = 'forkrail-web'

/** Of two ways to say something, the one that fits where the install runs. */
export const say = (onAws: string, onAServer: string) => (onServer ? onAServer : onAws)

/** What this install is called on its pages: "Set for this server, every project." */
export const INSTALL = say('install', 'server')
