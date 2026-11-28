# FINDIT — Server



RESTful Express and PostgreSQL backend API for **FINDIT**, handling authentication, lost-and-found item listings, media uploads, ownership verification claims, and user notifications.



- **Live API:** https://findit-server-8hhy.onrender.com

- **Health Endpoint:** https://findit-server-8hhy.onrender.com/api/health

- **Live Client:** https://findit-ycfih.vercel.app

- **Client Repository:** https://github.com/villaincause/findit-client



---



## Tech Stack



- **Runtime & Framework:** Node.js, Express

- **Database:** PostgreSQL (`pg` connection pool) hosted on Neon

- **Media Storage:** Cloudinary

- **Authentication:** HTTP-only cross-site cookies (`sameSite: 'none'`, `secure: true` in production)

- **Deployment:** Render Web Service



---



## Database Schema



The PostgreSQL database (`findit_db`) is structured around four core tables:



- **`users`**: Student/staff accounts, credentials, roles, and profile metadata.

- **`items`**: Lost and found reports (`type`, `title`, `description`, `category`, `campus_location`, `date_occurred`, `image_url`, `verification_question`, `status`, `reporter_id`).

- **`claims`**: Ownership claim submissions linked to items and claimants with verification responses and approval status.

- **`notifications`**: Status updates for item reporters and claimants.



---



## API Overview



| Method | Endpoint | Description |

| :--- | :--- | :--- |

| `GET` | `/api/health` | Verifies Express server and Neon PostgreSQL connection status |

| `GET` | `/api/items?type=lost\|found` | Retrieves lost or found listings with reporter details and pending claim counts |

| `POST` | `/api/items` | Creates a new lost or found item report |

| `GET` | `/api/auth/me` | Validates the active session cookie and returns the current user |

| `POST` | `/api/auth/register` | Registers a new user account |

| `POST` | `/api/auth/login` | Authenticates a user and sets an HTTP-only session cookie |

| `POST` | `/api/auth/logout` | Clears the active session cookie |

| `POST` | `/api/claims` | Submits an ownership verification claim for an item |

| `GET` | `/api/notifications` | Fetches notifications for the authenticated user |



---



## Environment Variables



Create a `.env` file in the root of `findit-server`:



~~~env

PORT=5000

NODE_ENV=production

DATABASE_URL=postgresql://user:password@host/findit_db?sslmode=require

CLIENT_URL=https://findit-ycfih.vercel.app

JWT_SECRET=your_jwt_secret_key

CLOUDINARY_CLOUD_NAME=your_cloud_name

CLOUDINARY_API_KEY=your_api_key

CLOUDINARY_API_SECRET=your_api_secret

~~~



---



## Local Development



~~~bash

git clone https://github.com/villaincause/findit-server.git

cd findit-server

npm install

npm start

~~~



---



## Deployment (Render)



1. Create a **Web Service** connected to `findit-server` with the start command `node index.js`.

2. Configure `DATABASE_URL` with your Neon PostgreSQL connection string.

3. Set `CLIENT_URL` to `https://findit-ycfih.vercel.app` (exact origin with `https://` and no trailing slash) so CORS and cross-origin session cookies authenticate properly behind Render's reverse proxy (`trust proxy`).



---



## Author



**Nahidul Islam Prince** — [GitHub](https://github.com/villaincause) · [Portfolio](https://portfolio-villain-hub.vercel.app)