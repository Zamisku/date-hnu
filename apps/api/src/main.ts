import { NestFactory } from '@nestjs/core';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { AppModule } from './app.module';
import { ApiValidationPipe } from './common/api-validation.pipe';
import { HttpExceptionFilter } from './common/filters/http-exception.filter';
import { mountAuthenticatedDocsRoute } from './modules/projects/docs-route';

async function bootstrap() {
  const app = await NestFactory.create(AppModule);

  app.setGlobalPrefix('api', { exclude: ['/'] });
  app.enableCors({ origin: process.env.WEB_ORIGIN ?? 'http://localhost:5173' });
  app.useGlobalPipes(
    new ApiValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
    }),
  );
  app.useGlobalFilters(new HttpExceptionFilter());

  // Registered before Swagger so a bearer token can return JSON from this
  // path. Unauthenticated GET /api/docs still falls through to Swagger UI.
  mountAuthenticatedDocsRoute(app);

  const doc = new DocumentBuilder()
    .setTitle('项目管理平台 API')
    .setDescription('项目管理平台 API')
    .setVersion('0.5.0')
    .addBearerAuth()
    .build();
  SwaggerModule.setup('api/docs', app, SwaggerModule.createDocument(app, doc));

  await app.listen(process.env.API_PORT ?? 3000);
}
void bootstrap();
