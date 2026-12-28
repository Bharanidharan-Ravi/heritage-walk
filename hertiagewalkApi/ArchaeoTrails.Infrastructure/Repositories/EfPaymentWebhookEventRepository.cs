using System.Collections.Generic;
using System.Linq;
using System.Threading.Tasks;
using ArchaeoTrails.Application.Interfaces;
using ArchaeoTrails.Domain.Entities;
using ArchaeoTrails.Infrastructure.Data;
using Microsoft.EntityFrameworkCore;

namespace ArchaeoTrails.Infrastructure.Repositories
{
    public class EfPaymentWebhookEventRepository : IPaymentWebhookEventRepository
    {
        private readonly AppDbContext _db;

        public EfPaymentWebhookEventRepository(AppDbContext db)
        {
            _db = db;
        }

        public async Task AddAsync(PaymentWebhookEvent webhookEvent)
        {
            _db.PaymentWebhookEvents.Add(webhookEvent);
            await _db.SaveChangesAsync();
        }

        public async Task UpdateAsync(PaymentWebhookEvent webhookEvent)
        {
            _db.PaymentWebhookEvents.Update(webhookEvent);
            await _db.SaveChangesAsync();
        }

        public async Task<IReadOnlyList<PaymentWebhookEvent>> GetByGatewayOrderIdsAsync(IEnumerable<string> gatewayOrderIds)
        {
            var ids = gatewayOrderIds
                .Where(x => !string.IsNullOrWhiteSpace(x))
                .Distinct()
                .ToList();
            if (ids.Count == 0) return new List<PaymentWebhookEvent>();

            return await _db.PaymentWebhookEvents
                .Where(e => e.GatewayOrderId != null && ids.Contains(e.GatewayOrderId))
                .OrderBy(e => e.ReceivedAt)
                .ToListAsync();
        }
    }
}
