/** Stand-in for billing-app's `@/features/pos/components/TableSelector` (a web <Select>). The
 * shared `useOrderCart` hook imports only this constant from it: the "counter sale, no table"
 * value. Android's table picker lives in src/features/billing. */
export const NO_TABLE = '__no_table__';
