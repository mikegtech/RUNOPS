import { createFileRoute } from '@tanstack/react-router'
import { OperatorApp } from '../operator/app'

export const Route = createFileRoute('/_operator')({ component: OperatorApp })
