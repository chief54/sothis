import { Body, Controller, Get, Param, Put, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { BankAccountsService } from './bank-accounts.service';
import { SetBankAccountDto } from './dto/set-bank-account.dto';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { PermissionsGuard } from '../auth/guards/permissions.guard';
import { RequirePermissions } from '../common/decorators/permissions.decorator';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { PERMISSIONS } from '../rbac/permissions.constants';
import { AuthenticatedPrincipal } from '../common/interfaces/authenticated-request.interface';

@ApiTags('payments')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, PermissionsGuard)
@Controller('payments')
export class BankAccountsController {
  constructor(private readonly bankAccounts: BankAccountsService) {}

  @Get('banks')
  @RequirePermissions(PERMISSIONS.COMPENSATION_MANAGE)
  @ApiOperation({ summary: 'Banks supported for direct bank transfer (Ghana, GHS)' })
  listBanks() {
    return this.bankAccounts.listBanks();
  }

  @Get('bank-accounts/:employeeId')
  @RequirePermissions(PERMISSIONS.COMPENSATION_MANAGE)
  @ApiOperation({ summary: "An employee's bank account on file, if any (account number masked)" })
  get(@Param('employeeId') employeeId: string, @CurrentUser() user: AuthenticatedPrincipal) {
    return this.bankAccounts.get(user.tenantId, employeeId);
  }

  @Put('bank-accounts/:employeeId')
  @RequirePermissions(PERMISSIONS.COMPENSATION_MANAGE)
  @ApiOperation({
    summary: "Set an employee's bank account for direct salary disbursement",
    description:
      'Resolves the account number against Paystack before saving, so the name on the account can be confirmed as correct.',
  })
  set(
    @Param('employeeId') employeeId: string,
    @Body() dto: SetBankAccountDto,
    @CurrentUser() user: AuthenticatedPrincipal,
  ) {
    return this.bankAccounts.set({ tenantId: user.tenantId, employeeId, dto, actorUserId: user.userId });
  }
}
