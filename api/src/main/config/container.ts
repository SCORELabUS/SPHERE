import PermanentLinkService from '../services/PermanentLinkService';
// deno-lint-ignore-file no-explicit-any
import { createContainer, asValue, asClass, asFunction, AwilixContainer } from "awilix";
import dotenv from "dotenv";
import process from "node:process";

import MongooseUserRepository from "../repositories/mongoose/UserRepository";
import MongoosePricingRepository from "../repositories/mongoose/PricingRepository";
import MongoosePricingCollectionRepository from "../repositories/mongoose/PricingCollectionRepository";
import OrganizationRepository from '../repositories/mongoose/OrganizationRepository';
import OrganizationMembershipRepository from '../repositories/mongoose/OrganizationMembershipRepository';
import OrganizationInvitationRepository from '../repositories/mongoose/OrganizationInvitationRepository';
import EntityPermissionRepository from '../repositories/mongoose/EntityPermissionRepository';
import NotificationRepository from '../repositories/mongoose/NotificationRepository';
import PricingFollowRepository from '../repositories/mongoose/PricingFollowRepository';
import OrbitConversationRepository from '../repositories/mongoose/OrbitConversationRepository';
import OrbitPlanRepository from '../repositories/mongoose/OrbitPlanRepository';
import OrbitAuditLogRepository from '../repositories/mongoose/OrbitAuditLogRepository';

import UserService from "../services/UserService";
import PricingService from "../services/PricingService";
import PricingCollectionService from "../services/PricingCollectionService";
import CacheService from "../services/CacheService";
import HealthService from "../services/HealthService";
import OrganizationService from '../services/OrganizationService';
import PermissionService from '../services/PermissionService';
import UserSettingsService from '../services/UserSettingsService';
import NotificationService from '../services/NotificationService';
import PricingFollowService from '../services/PricingFollowService';
import ApiKeyService from '../services/ApiKeyService';
import ScoretechIdentityService from '../services/ScoretechIdentityService';
import AuthProviderService from '../services/AuthProviderService';
import BrevoEmailService from '../services/email/BrevoEmailService';
import EmailVerificationService from '../services/EmailVerificationService';
import PasswordResetService from '../services/PasswordResetService';
import OrbitLlmClient from '../services/orbit/OrbitLlmClient';
import OrbitPlanService from '../services/orbit/OrbitPlanService';
import OrbitImportService from '../services/orbit/OrbitImportService';
import OrbitExecutorService from '../services/orbit/OrbitExecutorService';
import OrbitService from '../services/orbit/OrbitService';
import OrbitMcpService from '../services/orbit/OrbitMcpService';
import OrbitEditorService from '../services/orbit/OrbitEditorService';
import OidcService from '../services/OidcService';
import OAuthService from '../services/OAuthService';
import OAuthRepository from '../repositories/mongoose/OAuthRepository';
import ServiceTreeRepository from '../repositories/mongoose/ServiceTreeRepository';
import ServiceTreeService from '../services/ServiceTreeService';
import PricingPullRequestRepository from '../repositories/mongoose/PricingPullRequestRepository';
import PricingPullRequestService from '../services/PricingPullRequestService';
import PricingPullRequestNotifier from '../services/PricingPullRequestNotifier';
import OrganizationMemberViewService from '../services/OrganizationMemberViewService';
import PricingAnonymousLinkRepository from '../repositories/mongoose/PricingAnonymousLinkRepository';
import PricingAnonymousLinkService from '../services/PricingAnonymousLinkService';
import MarkdownDocumentRepository from '../repositories/mongoose/MarkdownDocumentRepository';
import PricingDatasheetService from '../services/PricingDatasheetService';
import PricingFavoriteRepository from '../repositories/mongoose/PricingFavoriteRepository';
import PricingFavoriteService from '../services/PricingFavoriteService';
import UserAiModelsRepository from '../repositories/mongoose/UserAiModelsRepository';
import { createAiProviderService } from './aiProviders';
import CollectionImportRepository from '../repositories/mongoose/CollectionImportRepository';
import CollectionImportService from '../services/CollectionImportService';

dotenv.config();

function initContainer(databaseType: string): AwilixContainer {
  const container: AwilixContainer = createContainer();
  let userRepository, pricingRepository, pricingCollectionRepository, organizationRepository, organizationMembershipRepository, organizationInvitationRepository, entityPermissionRepository, notificationRepository, pricingFollowRepository, orbitConversationRepository, orbitPlanRepository, orbitAuditLogRepository;

  switch (databaseType) {
    case "mongoDB":
      userRepository = new MongooseUserRepository();
      pricingRepository = new MongoosePricingRepository();
      pricingCollectionRepository = new MongoosePricingCollectionRepository();
      organizationRepository = new OrganizationRepository();
      organizationMembershipRepository = new OrganizationMembershipRepository();
      organizationInvitationRepository = new OrganizationInvitationRepository();
      entityPermissionRepository = new EntityPermissionRepository();
      notificationRepository = new NotificationRepository();
      pricingFollowRepository = new PricingFollowRepository();
      orbitConversationRepository = new OrbitConversationRepository();
      orbitPlanRepository = new OrbitPlanRepository();
      orbitAuditLogRepository = new OrbitAuditLogRepository();
      break;
    default:
      throw new Error(`Unsupported database type: ${databaseType}`);
  }
  container.register({
    oauthRepository: asValue(new OAuthRepository()),
    oauthService: asClass(OAuthService).singleton(),
    oidcService: asClass(OidcService).singleton(),
    serviceTreeRepository: asValue(new ServiceTreeRepository()),
    serviceTreeService: asClass(ServiceTreeService).singleton(),
    pricingAnonymousLinkRepository: asValue(new PricingAnonymousLinkRepository()),
    pricingAnonymousLinkService: asClass(PricingAnonymousLinkService).singleton(),
    markdownDocumentRepository: asValue(new MarkdownDocumentRepository()),
    pricingDatasheetService: asClass(PricingDatasheetService).singleton(),
    pricingFavoriteRepository: asValue(new PricingFavoriteRepository()),
    pricingFavoriteService: asClass(PricingFavoriteService).singleton(),
    userAiModelsRepository: asValue(new UserAiModelsRepository()),
    aiProviderService: asFunction(createAiProviderService).singleton(),
    collectionImportRepository: asValue(new CollectionImportRepository()),
    collectionImportService: asClass(CollectionImportService).singleton(),
    userRepository: asValue(userRepository),
    pricingRepository: asValue(pricingRepository),
    pricingCollectionRepository: asValue(pricingCollectionRepository),
    organizationRepository: asValue(organizationRepository),
    organizationMembershipRepository: asValue(organizationMembershipRepository),
    organizationInvitationRepository: asValue(organizationInvitationRepository),
    entityPermissionRepository: asValue(entityPermissionRepository),
    notificationRepository: asValue(notificationRepository),
    pricingFollowRepository: asValue(pricingFollowRepository),
    pricingPullRequestRepository: asValue(new PricingPullRequestRepository()),
    orbitConversationRepository: asValue(orbitConversationRepository),
    orbitPlanRepository: asValue(orbitPlanRepository),
    orbitAuditLogRepository: asValue(orbitAuditLogRepository),
    userService: asClass(UserService).singleton(),
    permanentLinkService: asClass(PermanentLinkService).singleton(),
    pricingService: asClass(PricingService).singleton(),
    pricingCollectionService: asClass(PricingCollectionService).singleton(),
    cacheService: asClass(CacheService).singleton(),
    healthService: asClass(HealthService).singleton(),
    organizationService: asClass(OrganizationService).singleton(),
    organizationMemberViewService: asClass(OrganizationMemberViewService).singleton(),
    permissionService: asClass(PermissionService).singleton(),
    userSettingsService: asClass(UserSettingsService).singleton(),
    notificationService: asClass(NotificationService).singleton(),
    pricingFollowService: asClass(PricingFollowService).singleton(),
    pricingPullRequestService: asClass(PricingPullRequestService).singleton(),
    pricingPullRequestNotifier: asClass(PricingPullRequestNotifier).singleton(),
    apiKeyService: asClass(ApiKeyService).singleton(),
    authProviderService: asClass(AuthProviderService).singleton(),
    scoretechIdentityService: asClass(ScoretechIdentityService).singleton(),
    emailService: asClass(BrevoEmailService).singleton(),
    emailVerificationService: asClass(EmailVerificationService).singleton(),
    passwordResetService: asClass(PasswordResetService).singleton(),
    orbitLlmClient: asClass(OrbitLlmClient).singleton(),
    orbitPlanService: asClass(OrbitPlanService).singleton(),
    orbitImportService: asClass(OrbitImportService).singleton(),
    orbitExecutorService: asClass(OrbitExecutorService).singleton(),
    orbitService: asClass(OrbitService).singleton(),
    orbitMcpService: asClass(OrbitMcpService).singleton(),
    orbitEditorService: asClass(OrbitEditorService).singleton(),
  });
  return container;
}

let container: AwilixContainer | null = null;
if (!container) { container = initContainer(process.env.DATABASE_TECHNOLOGY ?? ""); }

export default container as AwilixContainer;
