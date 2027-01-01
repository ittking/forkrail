/*
 * Where this dashboard's install runs: on AWS, or on a server of one's own. There its router starts
 * the dashboard with FORKRAIL_SERVER=1 and the server's own store as its AWS endpoint, so everything
 * that reads and writes state works as it does on AWS. What only AWS has (its regions, prices, the
 * machines routers run on) isn't there, and people can sign in without a GitHub App.
 */

import os from 'node:os'

export const onServer = process.env.FORKRAIL_SERVER === '1'

const UPLOADS_PATH = '/_forkrail/upload/'

/**
 * Where this process itself sends a source, to the address control signed. On a server that's a path
 * at the dashboard's own address, which the router hands to the store (crates/router/src/uploads.rs);
 * the dashboard reaches the store by itself.
 */
export const uploadAddress = (url: string) => (url.startsWith(UPLOADS_PATH) ? `${process.env.AWS_ENDPOINT_URL}/${url.slice(UPLOADS_PATH.length)}` : url)

/** The server this dashboard runs on: its memory, and its processors as the router counts them. */
export const serverSize = () => ({ memoryMb: Math.floor(os.totalmem() / 2 ** 20), processors: os.availableParallelism() })
