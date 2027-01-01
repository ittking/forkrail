/*
 * The dashboard's table (src/server/web-table.ts) in memory, for tests: importing this puts it in
 * place of DynamoDB. It reads the expressions the dashboard writes (AND, OR, parentheses, =, <, >,
 * <=, attribute_exists and attribute_not_exists; SET, if_not_exists, ADD and REMOVE) and throws at
 * any other, so a test never passes on one it didn't understand.
 */

import { DynamoDBClient } from '@aws-sdk/client-dynamodb'

// No network calls are made. The SDK still requires explicit local configuration.
process.env.AWS_ENDPOINT_URL = 'http://127.0.0.1:1'
process.env.AWS_ACCESS_KEY_ID = 'mock-table'
process.env.AWS_SECRET_ACCESS_KEY = 'mock-table'
const preview = await import('../src/server/preview-table.ts')
export const { rows, next, row, seed, under } = preview
DynamoDBClient.prototype.send = preview.send as never
