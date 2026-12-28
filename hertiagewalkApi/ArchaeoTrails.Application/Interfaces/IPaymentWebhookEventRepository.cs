using System.Collections.Generic;
using System.Threading.Tasks;
using ArchaeoTrails.Domain.Entities;

namespace ArchaeoTrails.Application.Interfaces
{
    /// <summary>Audit log of verified gateway webhooks (PaymentWebhookEvents table).</summary>
    public interface IPaymentWebhookEventRepository
    {
        Task AddAsync(PaymentWebhookEvent webhookEvent);
        Task UpdateAsync(PaymentWebhookEvent webhookEvent);

        /// <summary>
        /// All verified webhook events for the given gateway order ids, ordered by
        /// ReceivedAt ascending. Used by the admin UI to show why a submission
        /// failed/expired.
        /// </summary>
        Task<IReadOnlyList<PaymentWebhookEvent>> GetByGatewayOrderIdsAsync(IEnumerable<string> gatewayOrderIds);
    }
}
