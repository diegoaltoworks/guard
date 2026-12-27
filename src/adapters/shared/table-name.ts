/** Table names go into the SQL as they are, so nothing odd may get through. */
export function checkTableName(name: string): string {
  if (!/^\w+(\.\w+)?$/.test(name))
    throw new Error('A table name can have letters, digits and _, with one dot for a schema');
  return name;
}
