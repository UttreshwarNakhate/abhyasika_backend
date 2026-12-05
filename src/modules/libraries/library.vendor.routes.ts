import type { Router } from 'express';
import { DocumentedRouter } from '../../shared/openapi/documented-router.js';
import { libraryVendorController as c } from './library.vendor.controller.js';
import { libraryIdParams } from './library.schema.js';
import { createLibraryBody, paymentSettingsBody, pricePreviewQuery, replacePricesBody, updateLibraryBody } from './library.vendor.schema.js';

const byId = { params: libraryIdParams };

/**
 * Mounted at /api/v1/owner/libraries (owner role). Every route is scoped to the caller's own
 * library: anyone else's library answers 404, never 403, so existence is not revealed.
 * Paths keep :libraryId even though V1 allows one library, so branches (V2) need no API change.
 */
export function libraryVendorRoutes(basePath: string): Router {
  return (
    new DocumentedRouter(basePath, 'Owner · Library')
      .route({ method: 'get', path: '/', summary: 'My libraries (one in V1)', schemas: {} }, c.list)
      .route(
        {
          method: 'post',
          path: '/',
          summary: 'Create my library as a draft',
          description: '409 LIBRARY_ALREADY_EXISTS if the owner already has one (V1: one library per owner).',
          schemas: { body: createLibraryBody },
          successStatus: 201,
        },
        c.create,
      )
      .route(
        { method: 'get', path: '/:libraryId', summary: 'Library details, seat summary and readiness problems', schemas: byId },
        c.get,
      )
      .route(
        {
          method: 'patch',
          path: '/:libraryId',
          summary: 'Update library details',
          description:
            'On an approved library, changing name, address, city, area or pincode sends it back to pending for admin review [PCC]. Not allowed while the library or owner is suspended.',
          schemas: { params: libraryIdParams, body: updateLibraryBody },
        },
        c.update,
      )
      .route(
        {
          method: 'post',
          path: '/:libraryId/submit',
          summary: 'Submit for admin approval (draft | rejected → pending)',
          description: 'Requires an approved owner (409 OWNER_NOT_APPROVED) and a ready library (422 LIBRARY_INCOMPLETE lists every problem).',
          schemas: byId,
        },
        c.submit,
      )
      .route({ method: 'post', path: '/:libraryId/pause', summary: 'Stop accepting new bookings', schemas: byId }, c.pause)
      .route({ method: 'post', path: '/:libraryId/resume', summary: 'Accept new bookings again', schemas: byId }, c.resume)
      // ── Pricing ──
      .route(
        { method: 'get', path: '/:libraryId/prices', summary: 'Price matrix (standard price + on-site extra per seat type and plan)', schemas: byId },
        c.getPrices,
      )
      .route(
        {
          method: 'put',
          path: '/:libraryId/prices',
          summary: 'Replace the price matrix',
          description:
            'Amounts in paise. pricePaise = standard (online) price per day/month; onSiteExtraPaise = fixed extra per day/month for pay-at-library. Affects new bookings only. A live library must keep a price for every active seat type.',
          schemas: { params: libraryIdParams, body: replacePricesBody },
        },
        c.replacePrices,
      )
      .route(
        {
          method: 'get',
          path: '/:libraryId/prices/preview',
          summary: 'Server-side price breakdown for a booking',
          description: 'Same calculation the booking engine uses. 422 PRICE_NOT_CONFIGURED if the seat type/plan has no price.',
          schemas: { params: libraryIdParams, query: pricePreviewQuery },
        },
        c.previewPrice,
      )
      // ── Payment settings (vendor business QR) ──
      .route(
        { method: 'get', path: '/:libraryId/payment-settings', summary: 'Business UPI/QR details and accepted payment modes', schemas: byId },
        c.getPaymentSettings,
      )
      .route(
        {
          method: 'put',
          path: '/:libraryId/payment-settings',
          summary: 'Register or replace the business QR and accepted payment modes',
          description:
            'Online QR needs a UPI ID or a QR image path (libraries/<libraryId>/<file>). At least one mode must be enabled. Audited; the owner is notified.',
          schemas: { params: libraryIdParams, body: paymentSettingsBody },
        },
        c.updatePaymentSettings,
      )
      .route(
        {
          method: 'post',
          path: '/:libraryId/payment-settings/deactivate-qr',
          summary: 'Deactivate online QR payments and remove the stored UPI/QR details',
          description: '409 PAYMENT_MODE_REQUIRED unless on-site payments are enabled.',
          schemas: byId,
        },
        c.deactivateQr,
      ).router
  );
}
