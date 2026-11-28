# Operación de Firewall en Vercel — LABURANTE

> [!NOTE]
> Este documento registra la **configuración declarada por el propietario** sobre el Firewall de Vercel para LABURANTE. Su estado efectivo debe verificarse directamente desde el **Dashboard de Vercel**. No se realizó inspección en vivo del panel desde el repositorio ni se modificó ninguna regla de producción.

## Topología de red declarada

- **Proxy / CDN delante de Vercel:** Cloudflare.
- **Hosting frontend:** Vercel.

## Configuración de Vercel Firewall declarada por el propietario

| Mecanismo | Estado declarado | Criterio operativo |
|---|---|---|
| Bot Protection | `LOG` | Observación de tráfico automatizado sin bloquear tráfico legítimo |
| AI Crawlers | `LOG` | Registro de actividad sin bloqueo |
| AI Assistants | `LOG` | Registro de actividad sin bloqueo |
| BotID | `Disabled` | Deshabilitado para evitar fricción o falsos positivos |

## Reglas operativas

1. **No habilitar `Challenge` ni bloquear crawlers** sin evaluación previa junto al propietario, dado que Cloudflare ya actúa como proxy delante de Vercel.
2. **No modificar reglas WAF ni configuración de producción** desde este repositorio.
3. Para auditar o ajustar esta configuración en el futuro, verificar directamente en **Vercel Dashboard → Project → Firewall**.
