import type { StoragePort } from '../ports/storage.js';
import { byVersion, storageFrom } from './storage.js';

type Text = { S: string };
/** The part of the "DynamoDB" client, from "@aws-sdk/client-dynamodb", that this adapter uses. */
export interface DynamoClient {
  getItem(input: {
    TableName: string;
    Key: Record<string, Text>;
    ConsistentRead: true;
  }): Promise<{ Item?: Record<string, { S?: string | undefined }> | undefined }>;
  putItem(input: {
    TableName: string;
    Item: Record<string, Text | { N: string }>;
    ConditionExpression: string;
    ExpressionAttributeNames: Record<string, string>;
    ExpressionAttributeValues?: Record<string, Text>;
  }): Promise<unknown>;
}

/**
 * State in DynamoDB, one item for each step. The table's partition key is `id`, a string. To have
 * old items deleted, turn on time to live for `expiresAt`.
 */
export function dynamoStorage({
  client,
  table = 'guard_state',
  timeoutMs,
}: {
  readonly client: DynamoClient;
  readonly table?: string;
  /** How long one step may take in all, with any waiting and trying again. Default 5000. */
  readonly timeoutMs?: number;
}): StoragePort {
  return storageFrom({
    update: byVersion({
      timeoutMs,
      async read({ id }) {
        const { Item: item } = await client.getItem({
          TableName: table,
          Key: { id: { S: id } },
          ConsistentRead: true,
        });
        if (!item) return undefined;
        const [text, version] = [item['state']?.S, item['version']?.S];
        if (text === undefined || version === undefined)
          throw new Error('This item was not written by the guard');
        return { text, version };
      },
      async save({ id, text, version, was, expiresAt }) {
        try {
          await client.putItem({
            TableName: table,
            // Time to live is in seconds. Rounded up, so nothing goes early.
            Item: {
              id: { S: id },
              state: { S: text },
              version: { S: version },
              ...(expiresAt === null
                ? {}
                : { expiresAt: { N: String(Math.ceil(expiresAt / 1000)) } }),
            },
            ...(was === undefined
              ? {
                  ConditionExpression: 'attribute_not_exists(#k)',
                  ExpressionAttributeNames: { '#k': 'id' },
                }
              : {
                  ConditionExpression: '#k = :was',
                  ExpressionAttributeNames: { '#k': 'version' },
                  ExpressionAttributeValues: { ':was': { S: was } },
                }),
          });
          return true;
        } catch (error) {
          if (error instanceof Error && error.name === 'ConditionalCheckFailedException')
            return false;
          throw error;
        }
      },
    }),
  });
}
