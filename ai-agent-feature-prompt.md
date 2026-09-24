# TASK: Create Webhook Endpoint to Receive Incoming WhatsApp AI Agent Leads

Please add a new secure HTTP POST Webhook endpoint to this Lead Management System so it can automatically receive leads when a WhatsApp customer is handed off from our WhatsApp AI Agent.

## REQUIREMENTS:

1. **API Route**:
   - Create a `POST` route: `/api/webhooks/whatsapp-lead` (or equivalent API endpoint path in this project).

2. **Authentication / Security**:
   - Protect the endpoint with a secret token header check (`X-Webhook-Secret` or `Authorization: Bearer <WEBHOOK_SECRET>`).
   - Store the secret in `.env` as `WHATSAPP_AI_WEBHOOK_SECRET`.
   - If the incoming secret token is missing or invalid, return `401 Unauthorized`.

3. **Expected Inbound JSON Body**:
   The webhook will receive JSON data formatted as follows:
   ```json
   {
     "phone": "919876543210",
     "source": "WhatsApp AI Agent",
     "status": "New Lead",
     "handoff_reason": "Handoff keyword matched: talk to agent",
     "remarks": "Customer is interested in 19,999 offer. Requested human callback.",
     "chat_history": [
       {"direction": "inbound", "content": "Hello"},
       {"direction": "outbound", "content": "Hi! How can I help you?"},
       {"direction": "inbound", "content": "I want to speak with an agent"}
     ]
   }
   ```

4. **Lead Processing & Database Insertion**:
   - Check if a lead with this `phone` number already exists in the leads table:
     - **If Lead Exists**: Update the existing lead record with the new `remarks`, update `status` to `Handed Off / Requires Follow-up`, and append the new chat transcript to their notes history.
     - **If Lead Does Not Exist**: Create a brand new lead record with `phone`, `source: "WhatsApp AI Agent"`, `status: "New Lead"`, and `remarks`.

5. **Response**:
   - Return a `200 OK` JSON response:
     ```json
     {
       "status": "success",
       "message": "Lead received and saved successfully",
       "lead_id": 123
     }
     ```

6. **Logging & Error Handling**:
   - Wrap the controller/handler in a try-catch block.
   - Log incoming webhook data for debugging.
   - If an error occurs during lead saving, log the error and return a clean `500` error response.
