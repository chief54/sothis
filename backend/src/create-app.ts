import { INestApplication, ValidationPipe } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { ConfigService } from '@nestjs/config';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import helmet from 'helmet';
import cookieParser from 'cookie-parser';
import compression from 'compression';
import { AppModule } from './app.module';
import { SanitizePipe } from './common/pipes/sanitize.pipe';

/**
 * Builds and configures the Nest app, stopping short of listen(). Shared by
 * main.ts (local dev, calls listen itself) and api/index.ts (Vercel
 * serverless, hands the underlying Express instance to the platform instead).
 */
export async function createApp(): Promise<INestApplication> {
  const app = await NestFactory.create(AppModule, {
    logger: ['error', 'warn', 'log'],
    // Needed so PaystackWebhookController can verify Paystack's HMAC
    // signature against the exact bytes it signed — JSON.stringify(parsed
    // body) is not guaranteed to reproduce that byte-for-byte.
    rawBody: true,
  });
  const config = app.get(ConfigService);

  app.use(helmet());
  app.use(cookieParser());
  app.use(compression());

  app.enableCors({
    origin: config.get<string[]>('urls.corsOrigins'),
    credentials: true,
  });

  app.setGlobalPrefix('api');

  app.useGlobalPipes(
    new SanitizePipe(),
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
      transformOptions: { enableImplicitConversion: true },
    }),
  );

  const swaggerConfig = new DocumentBuilder()
    .setTitle('SOTHIS 1618 Smart HR ERP API')
    .setDescription('REST API for the SOTHIS 1618 multi-tenant HR ERP platform.')
    .setVersion('1.0')
    .addBearerAuth()
    .build();
  const document = SwaggerModule.createDocument(app, swaggerConfig);
  SwaggerModule.setup('api/docs', app, document);

  return app;
}
