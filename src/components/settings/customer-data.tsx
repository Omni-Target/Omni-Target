import { Button } from "@/components/ui/button";
import { Icon, type IconName } from "@/components/ui/icon";
import { cn } from "@/lib/utils";
import { Empty, PartTitle } from "./parts";

/** One customer data request as its workspace owner sees it (migration 0037). */
export interface CustomerDataRequest {
  request_id: string;
  status: "pending" | "exporting" | "ready" | "expired" | "withdrawn";
  customer_shopify_id: number | null;
  order_count: number;
  received_at: string;
  due_at: string;
  exported_at: string | null;
  expires_at: string | null;
  download_count: number;
}

const day = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "long", timeZone: "UTC" }) : null);
const PREPARING = { label: "Preparing", icon: "clock", colour: "text-slate" } as const;
const STATUS: Record<CustomerDataRequest["status"], { label: string; icon?: IconName; colour: string }> = {
  pending: PREPARING, exporting: PREPARING, ready: { label: "Ready", icon: "circle-check", colour: "text-pass" }, expired: { label: "Expired", colour: "text-slate" }, withdrawn: { label: "Erased", colour: "text-slate" },
};
function about(request: CustomerDataRequest): string {
  switch (request.status) {
    case "ready": return `You can download it until ${day(request.expires_at)}.${request.download_count ? ` Downloaded ${request.download_count === 1 ? "once" : `${request.download_count} times`}.` : ""}`;
    case "expired": return "We deleted the file after 30 days.";
    case "withdrawn": return "We deleted it, because this customer’s data has since been erased.";
    default: return `Shopify asks for it by ${day(request.due_at)}.`;
  }
}

/** When a buyer asks a shop for their data, the file appears here for its owner to pass on. Files are kept for 30 days. */
export function CustomerDataPart({ requests }: { requests: CustomerDataRequest[] }) {
  return (
    <div className="flex flex-col gap-6">
      <PartTitle title="Customer data requests" lead={`When a buyer asks your shop for their data, Shopify passes the request on to us.${requests.length ? " We keep the file for 30 days." : ""}`} />
      {!requests.length ? <Empty icon="shield" title="No requests" text="When one arrives, you’ll find its file here. You can then pass it on to the buyer." /> : (
        <ul className="flex flex-col divide-y divide-hair border-y border-hair">
          {requests.map((request) => {
            const status = STATUS[request.status];
            return (
              <li key={request.request_id} className="grid items-center gap-x-6 gap-y-1 py-3.5 max-md:grid-cols-[minmax(0,1fr)_auto] md:min-h-18 md:grid-cols-[minmax(0,1fr)_10rem_9rem_9rem]">
                <div className="flex min-w-0 flex-col gap-px"><h3 className="type-tl">{request.customer_shopify_id ? `Customer ${request.customer_shopify_id}` : "Customer data request"}</h3><p className="type-bm text-slate">{about(request)}</p></div>
                <p className={cn("flex items-center gap-1.5 type-tm max-md:self-start md:order-2", status.colour)}>{status.icon && <Icon name={status.icon} size={17} />}{status.label}</p>
                <p className="type-bm text-slate md:order-1 md:text-ink"><span className="md:sr-only">Received </span>{day(request.received_at)}</p>
                <div className="flex justify-end md:order-3">{request.status === "ready" && <Button variant="secondary" asChild><a href={`/api/compliance/exports/${request.request_id}`} download><Icon name="download" size={18} />Download</a></Button>}</div>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
