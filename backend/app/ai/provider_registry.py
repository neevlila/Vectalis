from app.ai.document.document_parser import DocumentParserService
from app.ai.providers.gemini_provider import GeminiProvider
from app.ai.providers.kumo_tabular_provider import KumoTabularProvider
from app.ai.providers.nvidia_bolt_provider import NvidiaBoltProvider
from app.ai.providers.nvidia_lightning_provider import NvidiaLightningProvider
from app.ai.providers.nvidia_super_vl_provider import NvidiaSuperVLProvider
from app.ai.retrieval.embedding_service import EmbeddingService
from app.ai.retrieval.reranking_service import RerankingService
from app.ai.types import GenerativeProvider, ProviderCapability, TaskType
from app.core.config import Settings


class ProviderRegistry:
    """Central registry enforcing task compatibility and exposing non-secret provider capabilities."""

    def __init__(self, settings: Settings) -> None:
        self.settings = settings
        self.gemini = GeminiProvider(settings)
        self.nvidia_bolt = NvidiaBoltProvider(settings)
        self.nvidia_lightning = NvidiaLightningProvider(settings)
        self.nvidia_super_vl = NvidiaSuperVLProvider(settings)
        self.kumo_tabular = KumoTabularProvider(settings)
        self.embedding = EmbeddingService(settings)
        self.reranking = RerankingService(settings)
        self.document_parser = DocumentParserService(settings)

        # Generative providers eligible for dashboard planning & conversational analytics
        self._generative_map: dict[str, GenerativeProvider] = {
            "gemini": self.gemini,
            "nvidia_bolt": self.nvidia_bolt,
        }

    def get_generative_provider(self, provider_id: str, task: TaskType) -> GenerativeProvider | None:
        provider = self._generative_map.get(provider_id)
        if provider is None:
            return None
        if task not in provider.supported_tasks:
            return None
        if not provider.is_available():
            return None
        return provider

    def list_capabilities(self) -> list[ProviderCapability]:
        return [
            ProviderCapability(
                id="gemini",
                display_name="Google Gemini",
                model=self.settings.GEMINI_MODEL,
                role="Primary generative planner & analyst",
                supported_tasks=["dashboard_plan", "conversational_analytics", "reasoning_benchmark"],
                enabled=self.settings.gemini_configured,
                configured=self.settings.gemini_configured,
                endpoint="generativelanguage.googleapis.com",
            ),
            ProviderCapability(
                id="nvidia_bolt",
                display_name="Nemotron 3.5 Bolt E4B",
                model=self.settings.NVIDIA_BOLT_MODEL,
                role="Conversational analytics & fallback generator",
                supported_tasks=["dashboard_plan", "conversational_analytics", "reasoning_benchmark"],
                enabled=self.settings.NVIDIA_BOLT_ENABLED,
                configured=self.settings.nvidia_bolt_configured,
                endpoint=self.settings.NVIDIA_BOLT_URL,
            ),
            ProviderCapability(
                id="nvidia_lightning",
                display_name="Nemotron 3.5 Lightning 30B A3B",
                model=self.settings.NVIDIA_LIGHTNING_MODEL,
                role="Multi-step reasoning benchmark",
                supported_tasks=["reasoning_benchmark"],
                enabled=self.settings.NVIDIA_LIGHTNING_ENABLED,
                configured=self.settings.nvidia_lightning_configured,
                endpoint=self.settings.NVIDIA_LIGHTNING_URL,
            ),
            ProviderCapability(
                id="nvidia_super_vl",
                display_name="Nemotron 3.5 Super VL 120B A12B",
                model=self.settings.NVIDIA_SUPER_VL_MODEL,
                role="Optional chart & visual report interpretation",
                supported_tasks=["visual_interpretation"],
                enabled=self.settings.NVIDIA_SUPER_VL_ENABLED,
                configured=self.settings.nvidia_super_vl_configured,
                endpoint=self.settings.NVIDIA_SUPER_VL_URL,
            ),
            ProviderCapability(
                id="nvidia_parse",
                display_name="Nemotron 3.5 Parse",
                model=self.settings.NVIDIA_PARSE_MODEL,
                role="Optional PDF & scanned document table extraction",
                supported_tasks=["document_parse"],
                enabled=self.settings.NVIDIA_PARSE_ENABLED,
                configured=self.settings.nvidia_parse_configured,
                endpoint=self.settings.NVIDIA_PARSE_URL,
            ),
            ProviderCapability(
                id="nvidia_embed",
                display_name="Nemotron 3.5 Embed 1B",
                model=self.settings.NVIDIA_EMBED_MODEL,
                role="Semantic context & historical insight retrieval",
                supported_tasks=["embedding"],
                enabled=self.settings.NVIDIA_EMBED_ENABLED,
                configured=self.settings.nvidia_embed_configured,
                endpoint=self.settings.NVIDIA_EMBED_URL,
            ),
            ProviderCapability(
                id="nvidia_rerank",
                display_name="Nemotron 3.5 Rerank 1B",
                model=self.settings.NVIDIA_RERANK_MODEL,
                role="Post-retrieval insight & passage reranking",
                supported_tasks=["reranking"],
                enabled=self.settings.NVIDIA_RERANK_ENABLED,
                configured=self.settings.nvidia_configured,
                endpoint=self.settings.NVIDIA_RERANK_URL,
            ),
            ProviderCapability(
                id="kumo_tabular",
                display_name="Kumo Tabular",
                model="kumo-tabular",
                role="Optional predictive regression/classification experiments",
                supported_tasks=["predictive_ml"],
                enabled=self.settings.KUMO_TABULAR_ENABLED,
                configured=self.settings.kumo_tabular_configured,
                endpoint=self.settings.KUMO_API_URL or "unconfigured",
            ),
            ProviderCapability(
                id="kumo_relational",
                display_name="Kumo Relational",
                model="kumo-relational",
                role="Multi-table relational prediction (deferred)",
                supported_tasks=[],
                enabled=False,
                configured=False,
                endpoint="deferred",
                deferred=True,
            ),
        ]
