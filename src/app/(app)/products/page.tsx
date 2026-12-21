"use client";

import { useState, useEffect, useMemo } from "react";
import { useRouter } from "next/navigation";
import { PackageOpen } from "lucide-react";
import { useStoreData } from "@/hooks/useStoreData";
import { PageContainer } from "@/components/layout/page-container";
import { PageHeader } from "@/components/layout/page-header";
import { Section } from "@/components/layout/section";
import { Skeleton } from "@/components/ui/skeleton";
import { EmptyState } from "@/components/ui/empty-state";
import {
  ProductCard,
  OutOfStockCard,
  PreFlightSheet,
  ProductsToolbar,
  type SortKey,
  type StockFilter,
  type ProductRow,
  type ProductLabel,
} from "@/components/products";
import {
  compareProductsForTest,
  describeGatewaySnapshotCoverage,
  gatewayRankScope,
  listGatewayTestCandidates,
} from "@/lib/gateway-decision";

interface StoreData {
  store?: { currency?: string; total_products?: number };
  products?: ProductRow[];
  generated_at?: string;
  data_quality?: { ingestion_complete?: boolean; product_coverage?: unknown };
}

function getProductLabel(product: ProductRow, maxSold: number): ProductLabel {
  const sold = product.units_sold || 0;
  if (sold === maxSold && sold > 0) return { text: "Best seller", tone: "success", best: true };
  if (sold >= 3) return { text: `${sold} units sold`, tone: "brand" };
  if (sold > 0) return { text: `${sold} unit${sold > 1 ? "s" : ""} sold`, tone: "muted" };
  return { text: "No sales yet — test with a small budget", tone: "faint" };
}

export default function ProductsPage() {
  const router = useRouter();
  const { data: storeResponse, isLoading: loading } = useStoreData();
  const storeData = (storeResponse?.data ?? null) as StoreData | null;

  const [search, setSearch] = useState("");
  const [sort, setSort] = useState<SortKey>("best");
  const [filter, setFilter] = useState<StockFilter>("all");

  // Dead Shopify session — send the user to the dashboard, which owns the
  // reconnect prompt, rather than rendering an empty product list here.
  useEffect(() => {
    if (storeResponse?.reauthRequired) router.replace("/dashboard");
  }, [storeResponse, router]);

  const storeCurrency = storeData?.store?.currency || "USD";

  const formatPrice = (price: number) => {
    try {
      return new Intl.NumberFormat(undefined, {
        style: "currency",
        currency: storeCurrency,
        minimumFractionDigits: 0,
        maximumFractionDigits: 0,
      }).format(price);
    } catch {
      return `${storeCurrency} ${price.toLocaleString()}`;
    }
  };

  const products = useMemo(() => storeData?.products ?? [], [storeData]);
  const inStockProducts = products.filter((p) => p.in_stock);
  const outOfStockProducts = products.filter((p) => !p.in_stock);
  const maxSold = Math.max(0, ...inStockProducts.map((p) => p.units_sold || 0));

  const matchesSearch = (p: ProductRow) =>
    !search.trim() || (p.name ?? "").toLowerCase().includes(search.trim().toLowerCase());

  const sortedInStock = useMemo(() => {
    const list = inStockProducts.filter(matchesSearch);
    return list.sort((a, b) => {
      switch (sort) {
        case "units_sold":
          if ((b.units_sold ?? 0) !== (a.units_sold ?? 0))
            return (b.units_sold ?? 0) - (a.units_sold ?? 0);
          return (b.revenue ?? 0) - (a.revenue ?? 0);
        case "revenue":
          return (b.revenue ?? 0) - (a.revenue ?? 0);
        case "price_high":
          return (b.price ?? 0) - (a.price ?? 0);
        case "price_low":
          return (a.price ?? 0) - (b.price ?? 0);
        case "name":
          return (a.name ?? "").localeCompare(b.name ?? "");
        case "best":
        default: {
          const decisionComparison = compareProductsForTest(a, b);
          if (decisionComparison !== 0) return decisionComparison;
          if ((b.units_sold ?? 0) !== (a.units_sold ?? 0))
            return (b.units_sold ?? 0) - (a.units_sold ?? 0);
          return (b.revenue ?? 0) - (a.revenue ?? 0);
        }
      }
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [inStockProducts, sort, search]);

  // The shared, deterministic candidate list (OT-ONEOFF-01, PR A), over the same in-stock products as before; its scope
  // names the in-stock Gateway candidates the rank was taken among, the top one's readiness and the snapshot's coverage.
  // Keyed on the memoised snapshot products (inStockProducts is rebuilt each render); the same in-stock population.
  const gatewayList = useMemo(() => listGatewayTestCandidates(products.filter((p) => p.in_stock)), [products]);
  const topGatewayEntry = gatewayList.candidates[0] ?? null;
  const topGatewayCandidate = topGatewayEntry?.product ?? null;
  const topGatewayScope = useMemo(
    () =>
      gatewayRankScope({
        coverage: describeGatewaySnapshotCoverage(storeData ?? {}),
        list: gatewayList,
        inputInStockOnly: true,
      }).sentence,
    [storeData, gatewayList],
  );

  const filteredOut = outOfStockProducts.filter(matchesSearch);

  const [selectedProductForPreFlight, setSelectedProductForPreFlight] =
    useState<ProductRow | null>(null);
  const [preFlightOpen, setPreFlightOpen] = useState(false);

  const onCreateCampaign = (product: ProductRow) => {
    setSelectedProductForPreFlight(product);
    setPreFlightOpen(true);
  };

  const handleLaunchExpress = ({
    product,
    goal,
    tone,
  }: {
    product: ProductRow;
    goal: string;
    tone: string;
  }) => {
    sessionStorage.setItem(
      "campaign_draft",
      JSON.stringify({
        product_name: product.name,
        // The product's Shopify ID: what the brief request names it by (Phase 6, task 4).
        product_id: product.id ?? null,
        product_description: product.description || product.name,
        product_image: product.image_url || "",
        product_variants:
          product.has_partial_stock && product.in_stock_variant_names
            ? product.in_stock_variant_names.join(", ")
            : "",
        product_price: product.price ? String(product.price) : "",
        is_new_launch: (product.units_sold ?? 0) < 3,
        gateway_classification: product.gateway_classification || "",
        campaign_goal: goal,
        tone_preference: tone,
        express_launch: true,
      }),
    );
    router.push("/campaigns?express=true");
  };

  const handleCustomizeManual = ({
    product,
    goal,
    tone,
  }: {
    product: ProductRow;
    goal: string;
    tone: string;
  }) => {
    sessionStorage.setItem(
      "campaign_draft",
      JSON.stringify({
        product_name: product.name,
        // The product's Shopify ID: what the brief request names it by (Phase 6, task 4).
        product_id: product.id ?? null,
        product_description: product.description || product.name,
        product_image: product.image_url || "",
        product_variants:
          product.has_partial_stock && product.in_stock_variant_names
            ? product.in_stock_variant_names.join(", ")
            : "",
        product_price: product.price ? String(product.price) : "",
        is_new_launch: (product.units_sold ?? 0) < 3,
        gateway_classification: product.gateway_classification || "",
        campaign_goal: goal,
        tone_preference: tone,
        express_launch: false,
      }),
    );
    router.push("/campaigns");
  };

  const showIn = filter === "all" || filter === "in";
  const showOut = filter === "all" || filter === "out";
  const isEmpty = !loading && products.length === 0;

  return (
    <PageContainer width="wide" className="space-y-6 pb-24 lg:pb-10">
      <PageHeader
        eyebrow="Store intelligence"
        title="Products"
        description={`${inStockProducts.length} in stock · ${outOfStockProducts.length} out of stock`}
      />

      {!isEmpty && (
        <ProductsToolbar
          search={search}
          onSearch={setSearch}
          sort={sort}
          onSort={setSort}
          filter={filter}
          onFilter={setFilter}
          inCount={inStockProducts.length}
          outCount={outOfStockProducts.length}
        />
      )}

      {loading ? (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
          {Array.from({ length: 8 }).map((_, i) => (
            <Skeleton key={i} className="h-80 rounded-2xl" />
          ))}
        </div>
      ) : isEmpty ? (
        <EmptyState
          icon={<PackageOpen />}
          title="No products found"
          description="Make sure your Shopify store has active products, then sync your store data."
        />
      ) : (
        <div className="space-y-10">
          {showIn && sortedInStock.length > 0 && (
            <Section
              title="Ready to advertise"
              description="In-stock products ranked by cold-acquisition gateway evidence, retention, and readiness."
            >
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
                {sortedInStock.map((product) => (
                  <ProductCard
                    key={String(product.id)}
                    product={product}
                    isTopGateway={
                      topGatewayCandidate != null &&
                      String(topGatewayCandidate.id) === String(product.id)
                    }
                    topGatewayReadiness={topGatewayEntry?.readiness ?? null}
                    topGatewayScope={topGatewayScope}
                    label={getProductLabel(product, maxSold)}
                    priceLabel={formatPrice(product.price ?? 0)}
                    revenueLabel={formatPrice(Math.round(product.revenue ?? 0))}
                    onCreateCampaign={onCreateCampaign}
                  />
                ))}
              </div>
            </Section>
          )}

          {showOut && filteredOut.length > 0 && (
            <Section
              title="Out of stock"
              description="Restock these before advertising — don't run ads on sold-out products."
            >
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
                {filteredOut.map((product) => (
                  <OutOfStockCard key={String(product.id)} product={product} />
                ))}
              </div>
            </Section>
          )}

          {sortedInStock.length === 0 && filteredOut.length === 0 && (
            <EmptyState
              compact
              icon={<PackageOpen />}
              title="No matching products"
              description="Try a different search or filter."
            />
          )}
        </div>
      )}

      <PreFlightSheet
        product={selectedProductForPreFlight}
        open={preFlightOpen}
        onOpenChange={setPreFlightOpen}
        currency={storeCurrency}
        onLaunchExpress={handleLaunchExpress}
        onCustomizeManual={handleCustomizeManual}
      />
    </PageContainer>
  );
}
