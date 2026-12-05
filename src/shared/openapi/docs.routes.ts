import { OpenApiGeneratorV31 } from '@asteasolutions/zod-to-openapi';
import { Router } from 'express';
import swaggerUi from 'swagger-ui-express';
import { registry } from './registry.js';

export function buildOpenApiDocument() {
  return new OpenApiGeneratorV31(registry.definitions).generateDocument({
    openapi: '3.1.0',
    info: {
      title: 'Abhyasika API',
      version: '1.0.0',
      description: 'Backend API for the Abhyasika study-space booking marketplace.',
    },
    servers: [{ url: '/' }],
  });
}

/** Mounted at /docs only when API_DOCS_ENABLED. Built lazily, after all modules registered. */
export function createDocsRouter(): Router {
  const router = Router();
  let document: ReturnType<typeof buildOpenApiDocument> | undefined;
  const getDocument = () => (document ??= buildOpenApiDocument());

  router.get('/openapi.json', (_req, res) => {
    res.json(getDocument());
  });
  router.use('/', swaggerUi.serve);
  router.get('/', (req, res, next) => {
    swaggerUi.setup(getDocument())(req, res, next);
  });
  return router;
}
