/** This dashboard's own project: `orbit-app-<project>` on Lambda, else ORBIT_PROJECT, else orbit-web. */
export const OWN_PROJECT = process.env.AWS_LAMBDA_FUNCTION_NAME?.replace(/^orbit-app-/, '') ?? process.env.ORBIT_PROJECT ?? 'orbit-web'
