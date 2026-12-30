/** What a page reads of a merchant's note about a permission they hold (GET /api/policy/authorisations). The rules about it are the server's. */
export interface PermissionNoteRecord {
  id: string;
  /** The record that stands; the ones it replaced stay in the history. */
  current: boolean;
  requirement_type: string;
  holder_type: string;
  holder_reference: string | null;
  reference: string | null;
  valid_until: string | null;
  state: string;
  /** The state now, with its date taken into account. */
  status: string;
}
