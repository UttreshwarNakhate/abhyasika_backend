import type { Router } from 'express';
import { DocumentedRouter } from '../../shared/openapi/documented-router.js';
import { financeAdminController as c } from './finance.admin.controller.js';
import {
  ledgerQuery,
  listOwnerBalancesQuery,
  ownerIdParams,
  payoutIdParams,
  recordSettlementBody,
  reverseSettlementBody,
} from './finance.schema.js';

export function financeAdminRoutes(basePath: string): Router {
  return new DocumentedRouter(basePath, 'Admin · Finance')
    .route(
      {
        method: 'get',
        path: '/owners',
        summary: 'Commission receivable per owner (highest outstanding first)',
        schemas: { query: listOwnerBalancesQuery },
      },
      c.listBalances,
    )
    .route(
      { method: 'get', path: '/owners/:ownerId', summary: 'Owner balance and settlement ledger', schemas: { params: ownerIdParams, query: ledgerQuery } },
      c.ownerLedger,
    )
    .route(
      {
        method: 'post',
        path: '/settlements',
        summary: 'Record commission received from an owner, or an adjustment',
        description:
          'Requires Idempotency-Key. 201 when recorded, 200 when the same key/request is replayed. Rejects duplicate references (409) and entries that would make the outstanding balance negative (422).',
        schemas: { body: recordSettlementBody },
        successStatus: 201,
        idempotent: true,
      },
      c.recordSettlement,
    )
    .route(
      {
        method: 'post',
        path: '/settlements/:payoutId/reverse',
        summary: 'Reverse a settlement entry (append-only correction)',
        description: 'Requires Idempotency-Key. An entry can be reversed once; reversals cannot be reversed.',
        schemas: { params: payoutIdParams, body: reverseSettlementBody },
        successStatus: 201,
        idempotent: true,
      },
      c.reverseSettlement,
    ).router;
}
